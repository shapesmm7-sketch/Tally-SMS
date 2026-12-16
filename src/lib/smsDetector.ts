import { registerPlugin, Capacitor, PermissionState } from '@capacitor/core';
import { db } from './db';
import { parseMoMoSMS, parseTransactionDate } from './smsParser';

export interface PermissionStatus {
  sms: PermissionState;
}

export interface SMSDetectionPlugin {
  getPendingSMS(): Promise<{ messages: Array<{ sender: string; body: string; timestamp: number }> }>;
  isBatteryOptimizationDisabled(): Promise<{ disabled: boolean }>;
  openBatteryOptimizationSettings(): Promise<void>;
  openAppSettings(): Promise<void>;
  checkPermissions(): Promise<PermissionStatus>;
  requestPermissions(): Promise<PermissionStatus>;
  checkSmsPermissionNative(): Promise<{ granted: boolean }>;
  listInboxSMS(options: { offset?: number; limit?: number; minDateMs?: number }): Promise<{
    messages: Array<{ _id?: number; address?: string; body?: string; date?: number; date_sent?: number; read?: number; type?: number }>;
    totalCount: number;
    hasMore: boolean;
  }>;
}

const SMSDetection = registerPlugin<SMSDetectionPlugin>('SMSDetection');

function getSmsPlugin() {
  return (window as any).SMS || (window as any).sms || (window as any).cordova?.plugins?.sms;
}

export async function listInboxSMSBatch(
  offset: number,
  limit: number,
  minDateMs: number = 0
): Promise<{
  messages: Array<{ _id?: number; address?: string; sender?: string; body?: string; date?: number }>;
  hasMore: boolean;
  usedNativePlugin: boolean;
}> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await SMSDetection.listInboxSMS({ offset, limit, minDateMs });
      if (res && Array.isArray(res.messages)) {
        return {
          messages: res.messages,
          hasMore: Boolean(res.hasMore),
          usedNativePlugin: true,
        };
      }
    } catch (err) {
      console.warn('SMSDetection.listInboxSMS failed, falling back to cordova-plugin-sms', err);
    }
  }

  const sms = getSmsPlugin();
  if (!sms || typeof sms.listSMS !== 'function') {
    return { messages: [], hasMore: false, usedNativePlugin: false };
  }

  return new Promise((resolve, reject) => {
    sms.listSMS(
      {
        box: 'inbox',
        indexFrom: offset,
        maxCount: limit,
        sort: 'date DESC',
      },
      (messages: any[]) => {
        const list = Array.isArray(messages) ? messages : [];
        resolve({
          messages: list,
          hasMore: list.length >= limit,
          usedNativePlugin: false,
        });
      },
      (err: any) => reject(err)
    );
  });
}

export async function checkSmsPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  
  // Try native custom plugin first
  try {
    const res = await SMSDetection.checkSmsPermissionNative();
    if (res.granted) return true;
  } catch (error) {
    console.log("Custom plugin checkSmsPermissionNative not available", error);
  }

  // Fallback to standard checkPermissions
  try {
    const status = await SMSDetection.checkPermissions();
    if (status.sms === 'granted') return true;
  } catch (error) {
    console.log("Custom plugin checkPermissions not available", error);
  }

  // Fallback to cordova plugin if available
  const sms = getSmsPlugin();
  if (sms && typeof sms.hasPermission === 'function') {
    return new Promise((resolve) => {
      sms.hasPermission((has: boolean) => resolve(has), () => resolve(false));
    });
  }

  return false;
}

export async function requestSmsPermissions(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  
  console.log("Requesting SMS permissions...");
  
  // Check if already granted
  if (await checkSmsPermission()) {
    console.log("SMS permission already granted");
    return true;
  }

  let finalGranted = false;

  // Try custom plugin request first
  try {
    console.log("Trying SMSDetection.requestPermissions()");
    const status = await SMSDetection.requestPermissions();
    console.log("SMSDetection permission status:", JSON.stringify(status));
    if (status.sms === 'granted') {
      finalGranted = true;
    }
  } catch (error) {
    console.log("Custom plugin requestPermissions not available or failed", error);
  }

  if (finalGranted) return true;

  // Fallback to cordova plugin request - often more reliable for SMS on older Android
  const sms = getSmsPlugin();
  if (sms && typeof sms.requestPermission === 'function') {
    console.log("Trying cordova-plugin-sms requestPermission()");
    const cordovaGranted = await new Promise<boolean>((resolve) => {
      sms.requestPermission(
        () => {
          console.log("Cordova SMS permission granted");
          resolve(true);
        }, 
        (err: any) => {
          console.error("Cordova SMS permission request failed", err);
          resolve(false);
        }
      );
    });
    if (cordovaGranted) return true;
  }

  // One last check just in case the OS granted it but the plugin didn't return correctly
  const lastCheck = await checkSmsPermission();
  console.log("Final checkSmsPermission result:", lastCheck);
  return lastCheck;
}

export async function openSettingsFallback(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SMSDetection.openAppSettings();
  } catch (e) {
    console.error("Failed to open app settings via custom plugin", e);
  }
}


let isSyncingSMS = false;

export async function syncPendingSMS(limit: number = Infinity): Promise<{ count: number; limitReached: boolean }> {
  if (isSyncingSMS) return { count: 0, limitReached: false };
  
  if (!Capacitor.isNativePlatform()) {
    return { count: 0, limitReached: false };
  }
  
  isSyncingSMS = true;
  try {
    // First check if the user actually enabled this feature
    if (localStorage.getItem('momo_sms_enabled') !== 'true') {
      return { count: 0, limitReached: false };
    }

    // Verify permission (prefer native READ_SMS live check)
    const hasPermission = await checkSmsPermission();
    if (!hasPermission) {
      return { count: 0, limitReached: false };
    }

    let autoSyncStartTimeStr = localStorage.getItem('momo_auto_sync_start_time');
    if (!autoSyncStartTimeStr) {
      autoSyncStartTimeStr = Date.now().toString();
      localStorage.setItem('momo_auto_sync_start_time', autoSyncStartTimeStr);
    }
    const lastClearedStr = localStorage.getItem('momo_last_cleared_date');
    const lastClearedTime = lastClearedStr ? parseInt(lastClearedStr, 10) : 0;
    const autoSyncStartTime = parseInt(autoSyncStartTimeStr, 10) || 0;
    const cutoffTime = Math.max(autoSyncStartTime, lastClearedTime);

    const existingTxs = await db.transactions.toArray();
    const existingTids = new Set(existingTxs.map(tx => tx.tid).filter(Boolean));
    const existingMessagesMap = new Map<string, any[]>();
    for (const tx of existingTxs) {
      if (tx.rawMessage) {
        const key = tx.rawMessage.trim().toLowerCase();
        if (!existingMessagesMap.has(key)) existingMessagesMap.set(key, []);
        existingMessagesMap.get(key)!.push(tx);
      }
    }

    let count = 0;
    let offset = 0;
    const maxBatchCount = 200;
    let hasMoreUnprocessed = false;

    while (!hasMoreUnprocessed) {
      const { messages, hasMore, usedNativePlugin } = await listInboxSMSBatch(offset, maxBatchCount, cutoffTime);
      if (!messages || messages.length === 0) {
        break;
      }

      for (const msg of messages) {
        const msgDateMs = typeof msg.date === 'number' ? msg.date : Number(msg.date);
        if (!Number.isNaN(msgDateMs) && cutoffTime > 0 && msgDateMs < cutoffTime) {
          continue;
        }

        const msgBody = msg.body || '';
        const msgAddress = msg.address || msg.sender || '';
        const parsed = parseMoMoSMS(msgBody, msgAddress);

        if (!parsed) continue;

        let txDate = new Date().toISOString();
        let finalTime = parsed.time;

        if (parsed.date) {
          txDate = parseTransactionDate(parsed.date, parsed.time);
        } else if (msg.date) {
          const d = new Date(msg.date);
          txDate = d.toISOString();
          if (!finalTime) {
            finalTime = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          }
        }

        let isDuplicate = false;
        let currentTxInDb: any = undefined;

        if (parsed.raw_message) {
          const raw = parsed.raw_message.trim().toLowerCase();
          const matchingTxs = existingMessagesMap.get(raw);
          if (matchingTxs && matchingTxs.length > 0) {
            const newMsgDate = new Date(txDate).getTime();
            for (const tx of matchingTxs) {
              const existDate = new Date(tx.date).getTime();
              if (Math.abs(newMsgDate - existDate) < 120000) {
                currentTxInDb = tx;
                isDuplicate = true;
                break;
              }
            }
          }
        }

        if (!isDuplicate && parsed.transaction_id) {
          currentTxInDb = await db.transactions.where('tid').equals(parsed.transaction_id).first();
          isDuplicate = existingTids.has(parsed.transaction_id) || !!currentTxInDb;
        }

        const incomeTypes = ['received', 'deposit', 'airtime_sold', 'commission'];
        const type: 'income' | 'expense' = incomeTypes.includes(parsed.transaction_type) ? 'income' : 'expense';
        const categoryMap: Record<string, string> = {
          received: 'Received',
          deposit: 'Deposit',
          withdrawal: 'Withdrawals',
          sent: 'Sent/paid',
          airtime_bought: 'Airtime bought',
          airtime_sold: 'Airtime sold',
          commission: 'Commission',
        };
        const categoryName = categoryMap[parsed.transaction_type] || 'Other';
        const note = parsed.sender_name ? `From ${parsed.sender_name}` : (parsed.receiver_name ? `To ${parsed.receiver_name}` : '');

        if (!isDuplicate) {
          if (count >= limit) {
            hasMoreUnprocessed = true;
            break;
          }

          try {
            const newId = await db.transactions.add({
              amount: parsed.amount || 0,
              type,
              category: categoryName,
              note,
              date: txDate,
              createdAt: new Date().toISOString(),
              tid: parsed.transaction_id || undefined,
              senderReceiverName: parsed.sender_name || parsed.receiver_name || undefined,
              smsDate: parsed.date || undefined,
              smsTime: finalTime || undefined,
              currency: parsed.currency || undefined,
              phoneNumber: parsed.phone_number || undefined,
              balance: parsed.balance ?? undefined,
              fee: parsed.fee ?? undefined,
              provider: parsed.provider || undefined,
              rawMessage: parsed.raw_message || msgBody,
            });

            const newTx = {
              id: newId,
              tid: parsed.transaction_id || undefined,
              rawMessage: parsed.raw_message || msgBody,
              category: categoryName,
              provider: parsed.provider || undefined,
              type,
              senderReceiverName: parsed.sender_name || parsed.receiver_name || undefined,
              phoneNumber: parsed.phone_number || undefined,
              smsDate: parsed.date || undefined,
              date: txDate,
            };

            count++;
            if (parsed.transaction_id) existingTids.add(parsed.transaction_id);
            if (parsed.raw_message) {
              const raw = parsed.raw_message.trim().toLowerCase();
              if (!existingMessagesMap.has(raw)) existingMessagesMap.set(raw, []);
              existingMessagesMap.get(raw)!.push(newTx);
            }
          } catch (e) {
            console.warn('Transaction already exists or error adding', e);
          }
        } else {
          const existingTx =
            currentTxInDb ||
            existingTxs.find(
              (t: any) =>
                (parsed.transaction_id && t.tid === parsed.transaction_id) ||
                (!parsed.transaction_id &&
                  parsed.raw_message &&
                  t.rawMessage &&
                  t.rawMessage.trim().toLowerCase() === parsed.raw_message.trim().toLowerCase())
            );
          if (existingTx && existingTx.id) {
            const updates: any = {};
            if (parsed.provider && existingTx.provider !== parsed.provider) {
              updates.provider = parsed.provider;
            }

            const needsClassificationRepair =
              Boolean(existingTx.rawMessage) &&
              (existingTx.category !== categoryName || existingTx.type !== type);
            const hasMoreDetails =
              (!existingTx.senderReceiverName && (parsed.sender_name || parsed.receiver_name)) ||
              (!existingTx.phoneNumber && parsed.phone_number);

            if (needsClassificationRepair || hasMoreDetails) {
              updates.type = type;
              updates.category = categoryName;
              updates.note = note;
              updates.senderReceiverName = parsed.sender_name || parsed.receiver_name || existingTx.senderReceiverName;
              if (parsed.phone_number) updates.phoneNumber = parsed.phone_number;
              if (parsed.amount && parsed.amount > 0 && existingTx.amount !== parsed.amount) updates.amount = parsed.amount;
              updates.rawMessage = parsed.raw_message || msgBody;
            }

            if (Object.keys(updates).length > 0) {
              await db.transactions.update(existingTx.id, updates);
              Object.assign(existingTx, updates);
            }
          }
        }
      }

      const firstMsgMs = messages.length > 0 ? Number(messages[0].date) : NaN;
      const lastMsgMs = messages.length > 0 ? Number(messages[messages.length - 1].date) : NaN;
      const isDescendingAndPastCutoff =
        !Number.isNaN(firstMsgMs) &&
        !Number.isNaN(lastMsgMs) &&
        firstMsgMs >= lastMsgMs &&
        cutoffTime > 0 &&
        lastMsgMs < cutoffTime;

      if (!hasMore || (!usedNativePlugin && messages.length < maxBatchCount) || isDescendingAndPastCutoff) {
        break;
      }

      offset += messages.length;
      if (offset >= 2000) {
        break;
      }
    }

    return { count, limitReached: hasMoreUnprocessed };
  } catch (err) {
    console.error('Error syncing SMS:', err);
    return { count: 0, limitReached: false };
  } finally {
    isSyncingSMS = false;
  }
}

