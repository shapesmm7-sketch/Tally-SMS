import { Capacitor } from '@capacitor/core';
import { db } from './db';
import { parseMoMoSMS, parseTransactionDate } from './smsParser';
import { listInboxSMSBatch, requestSmsPermissions } from './smsDetector';

// Declare the cordova plugins interface
declare global {
  interface Window {
    CdvPurchase?: any;
    store?: any;
    sms?: any;
    cordova?: any;
    SMS?: {
      hasPermission: (success: (hasPermission: boolean) => void, error: (err: any) => void) => void;
      requestPermission: (success: () => void, error: (err: any) => void) => void;
      listSMS: (filter: any, success: (data: any[]) => void, error: (err: any) => void) => void;
    };
  }
}

let isScanningUserInitiated = false;

export async function scanAndImportSMS(
  limit: number = Infinity,
  onProgress: (msg: string) => void,
  onComplete: (count: number, limitReached?: boolean) => void,
  onError: (err: string) => void
) {
  if (isScanningUserInitiated) return;

  if (!Capacitor.isNativePlatform() || limit <= 0) {
    if (limit <= 0) {
      onError('Daily scan limit reached. Upgrade to Premium for unlimited scans.');
    } else {
      onError('Auto-scan is only available on Android. Please use the manual paste option on the web.');
    }
    return;
  }
  
  isScanningUserInitiated = true;
  try {
    onProgress('Checking permissions...');

    const hasPerm = await requestSmsPermissions();
    if (!hasPerm) {
      onError('SMS permission denied. Please enable it in your phone settings to scan messages.');
      return;
    }

    onProgress('Syncing transactions...');

    let offset = 0;
    const maxCount = 500;
    let newTransactionsCount = 0;
    let limitReached = false;
    
    // Get existing transactions to avoid duplicates and repair misclassified rows
    const existingTxs = await db.transactions.toArray();
    const existingTidsMap = new Map<string, any>();
    const existingMessagesMap = new Map<string, any[]>();
    
    for (const tx of existingTxs) {
      if (tx.tid) {
        existingTidsMap.set(tx.tid, tx);
      }
      if (tx.rawMessage) {
        const raw = tx.rawMessage.trim().toLowerCase();
        if (!existingMessagesMap.has(raw)) existingMessagesMap.set(raw, []);
        existingMessagesMap.get(raw)!.push(tx);
      }
    }

    while (!limitReached) {
      onProgress(`Scanning messages... (checked ${offset})`);

      const { messages, hasMore, usedNativePlugin } = await listInboxSMSBatch(offset, maxCount, 0);
      if (!messages || messages.length === 0) {
        break;
      }

      for (const msg of messages) {
        const rawBody = msg.body || '';
        const msgAddress = msg.address || msg.sender || '';
        const parsed = parseMoMoSMS(rawBody, msgAddress);
        if (!parsed) continue;

        let txDate = new Date().toISOString();
        let finalTime = parsed.time;

        if (parsed.date) {
          try {
            txDate = parseTransactionDate(parsed.date, parsed.time);
          } catch {
            txDate = new Date().toISOString();
          }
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
          currentTxInDb = existingTidsMap.get(parsed.transaction_id);
          if (currentTxInDb) isDuplicate = true;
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
        let note = '';
        if (parsed.sender_name) note = `From ${parsed.sender_name}`;
        else if (parsed.receiver_name) note = `To ${parsed.receiver_name}`;

        if (!isDuplicate) {
          if (newTransactionsCount >= limit) {
            limitReached = true;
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
              rawMessage: parsed.raw_message || rawBody,
            });

            const txObj = {
              id: newId,
              tid: parsed.transaction_id || undefined,
              rawMessage: parsed.raw_message || rawBody,
              category: categoryName,
              provider: parsed.provider || undefined,
              type,
              senderReceiverName: parsed.sender_name || parsed.receiver_name || undefined,
              phoneNumber: parsed.phone_number || undefined,
              smsDate: parsed.date || undefined,
              date: txDate,
              amount: parsed.amount || 0,
            };

            if (parsed.transaction_id) {
              existingTidsMap.set(parsed.transaction_id, txObj);
            }

            if (parsed.raw_message) {
              const raw = parsed.raw_message.trim().toLowerCase();
              if (!existingMessagesMap.has(raw)) existingMessagesMap.set(raw, []);
              existingMessagesMap.get(raw)!.push(txObj);
            }
            newTransactionsCount++;
          } catch (e) {
            console.warn('Transaction already exists', e);
          }
        } else {
          const existingTx = currentTxInDb;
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
              if (parsed.amount && parsed.amount > 0 && existingTx.amount !== parsed.amount) {
                updates.amount = parsed.amount;
              }
              updates.rawMessage = parsed.raw_message || rawBody;
            }

            if (Object.keys(updates).length > 0) {
              await db.transactions.update(existingTx.id, updates);
              Object.assign(existingTx, updates);
            }
          }
        }
      }

      if (!hasMore || (!usedNativePlugin && messages.length < maxCount) || limitReached) {
        break;
      }

      offset += messages.length;
      // Yield briefly to keep UI responsive between large batches
      await new Promise((r) => setTimeout(r, 30));
    }

    onComplete(newTransactionsCount, limitReached);
  } catch (err: any) {
    onError('Failed to start scanning: ' + (err?.message || String(err)));
  } finally {
    isScanningUserInitiated = false;
  }
}
