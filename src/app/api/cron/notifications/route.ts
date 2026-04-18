import { NextResponse } from 'next/server';
import { db, messaging } from '@/lib/firebaseAdmin';

// Force Next.js to not cache this API route. Ensure it runs fresh on every cron invocation.
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  // Validate cron secret for security (Phase 4 requirement)
  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const now = new Date();
    // Round down to the nearest minute to avoid seconds throwing off calculations
    now.setUTCSeconds(0);
    now.setUTCMilliseconds(0);
    
    // Generate all standard 15-minute timezone offsets from -12:00 to +14:00 (in minutes)
    const offsets = [];
    for (let i = -720; i <= 840; i += 15) {
      offsets.push(i);
    }

    const queries = offsets.map(offset => {
      // Compute the local time in this timezone offset for exactly "now"
      const localTime = new Date(now.getTime() + offset * 60000);
      const localHour = localTime.getUTCHours();
      const localMinute = localTime.getUTCMinutes();
      
      return db.collection('reminders')
        .where('timezone_offset', '==', offset)
        .where('hour', '==', localHour)
        .where('minute', '==', localMinute)
        .get();
    });

    // Execute all queries in parallel
    const snapshots = await Promise.all(queries);
    const tokensToNotify: { token: string, habit_id: string }[] = [];

    // Aggregate matching records
    snapshots.forEach(snap => {
      if (!snap.empty) {
        snap.forEach(doc => {
          const data = doc.data();
          if (data.token && data.habit_id) {
            tokensToNotify.push({ token: data.token, habit_id: data.habit_id });
          }
        });
      }
    });

    if (tokensToNotify.length === 0) {
      return NextResponse.json({ success: true, notified: 0, message: 'No notifications triggered' });
    }

    // Build the FCM messages.
    // The Flutter app's background handler uses data['habit_id']
    // to query the SQLite DB and schedule/show the exact local notification.
    const messages = tokensToNotify.map(item => ({
      token: item.token,
      data: {
        type: 'habit_reminder',
        habit_id: String(item.habit_id),
      },
      // Used by APNs (iOS) to wake up the app in background
      apns: {
        payload: {
          aps: {
            'content-available': 1,
          },
        },
      },
      // Used by Android FCM to wake up background service
      android: {
        priority: 'high' as const,
      },
    }));

    // Send notifications in batches of 500 (Firebase admin SDK limit)
    const batchSize = 500;
    let successCount = 0;
    let failureCount = 0;

    for (let i = 0; i < messages.length; i += batchSize) {
      const batch = messages.slice(i, i + batchSize);
      const response = await messaging.sendEach(batch);
      successCount += response.successCount;
      failureCount += response.failureCount;

      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          console.error('Failed to send to token:', batch[idx].token, resp.error);
          // TODO: Look into deleting invalid/expired tokens from Firestore
          // if (resp.error?.code === 'messaging/invalid-registration-token' ||
          //     resp.error?.code === 'messaging/registration-token-not-registered') {
          //   // delete from firestore
          // }
        }
      });
    }

    return NextResponse.json({ 
      success: true, 
      notified: successCount, 
      failed: failureCount 
    });

  } catch (error: any) {
    console.error('Cron job error:', error);
    return NextResponse.json({ error: 'Internal Server Error', details: error.message }, { status: 500 });
  }
}
