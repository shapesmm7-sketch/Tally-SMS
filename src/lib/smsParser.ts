export interface ParsedSMS {
  transaction_type: "received" | "deposit" | "withdrawal" | "sent" | "airtime_bought" | "airtime_sold" | "airtime" | "commission" | "unknown";
  amount: number | null;
  currency: string | null;
  sender_name: string | null;
  receiver_name: string | null;
  phone_number: string | null;
  transaction_id: string | null;
  date: string | null;
  time: string | null;
  balance: number | null;
  fee: number | null;
  provider: string | null;
  confidence_score: number;
  raw_message: string;
}

export function normalizeProviderName(provider: string): string {
  if (!provider) return provider;
  
  // Clean up the string and remove common suffixes that create duplicate categories
  let p = provider.trim().toUpperCase();
  p = p.replace(/(?:\s|-)*(?:MOBILE\s*MONEY|MOBMONEY|MONEY)$/, '');

  if (p.startsWith('MTN') || p === 'MT' || p === 'MOKASH') return 'MTN';
  if (p.startsWith('AIRTEL')) return 'Airtel';
  if (p.startsWith('LYCA')) return 'Lycamobile';
  if (p.startsWith('M-PESA') || p.startsWith('MPESA')) return 'M-Pesa';
  if (p.startsWith('SAFARICOM')) return 'Safaricom';
  if (p.startsWith('ORANGE')) return 'Orange Money';
  if (p.startsWith('VODAFONE')) return 'Vodafone';
  if (p.startsWith('TIGO')) return 'Tigo';
  if (p.startsWith('ECOCASH')) return 'EcoCash';
  if (p.startsWith('BKASH')) return 'bKash';
  if (p.startsWith('WAVE')) return 'Wave';
  if (p.startsWith('PAYTM')) return 'Paytm';
  if (p.startsWith('HALOPESA')) return 'HaloPesa';
  if (p.startsWith('TELECEL')) return 'Telecel';
  if (p.startsWith('CHIPPER')) return 'Chipper';
  if (p.startsWith('ZAMTEL')) return 'Zamtel';
  if (p.startsWith('SASAPAY')) return 'Sasapay';
  if (p.startsWith('MOMO') || p.startsWith('MO MO')) return 'MoMo';
  
  // For any other provider, format nicely: First letter capitalized, rest lower (e.g., "Hello money" -> "Hello")
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

function extractPrimaryActionText(lower: string): string {
  // Remove URLs
  let cleaned = lower.replace(/https?:\/\/\S+/g, ' ');
  // Split into sentence/line segments so promo footers after transaction details don't hijack type detection
  const segments = cleaned
    .split(/(?:\.\s+|\n+|!\s+)/)
    .map(s => s.trim())
    .filter(Boolean);

  if (segments.length > 1) {
    const kept: string[] = [segments[0]];
    const promoSegmentPattern = /^(?:dial\s*\*|use\s+\*\d+|download\b|send\s+using\b|pay\s+using\b|pay\s+bills\b|buy\s+airtime\b|to\s+(?:buy|borrow|get|unlock|avoid|pay|win|check|activate|enjoy)\b|get\s+(?:free|up\s+to|\d+%\s*(?:bonus|off)|\d+\s*(?:mb|gb|min|mins|sms))|enjoy\b|win\b|visit\b|remember\b|no\s+charges\b|t&cs?\b|terms\b|powered\s+by\b|save\s+(?:with|on)\b|apply\s+for\b|check\s+(?:your\s+)?(?:balance|volume|limit)\s+on\b|for\s+(?:help|support|enquiries|more\s+info)\b)/i;
    for (let i = 1; i < segments.length; i++) {
      const seg = segments[i];
      if (promoSegmentPattern.test(seg)) {
        break;
      }
      kept.push(seg);
    }
    cleaned = kept.join('. ');
  }

  // Strip inline promo calls-to-action at the end of a sentence
  cleaned = cleaned.replace(
    /\b(?:dial\s+\*\d[\d*#]*|download\s+(?:the\s+)?(?:my?\w+|momo|airtel|safaricom)\s+app|send\s+using\s+(?:the\s+)?(?:my?\w+|momo|airtel)\s+app|buy\s+airtime\s+(?:on|via|using|with)\s+\S+).*$/i,
    ''
  );

  return cleaned.trim();
}

export function parseMoMoSMS(text: string, address?: string): ParsedSMS | null {
  if (!text || !text.trim()) return null;

  let cleanText = text;
  
  // Move any leading date/time lines to the bottom, but don't truncate arbitrary lines
  const cleanLines = cleanText.split('\n');
  const linesToMove = [];
  let moveCount = 0;
  
  for (let i = 0; i < cleanLines.length; i++) {
    const l = cleanLines[i].trim();
    // Only move date/time if it's explicitly a date or time line
    const isDateOrTime = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[, ]|^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[, ]*[0-9]{1,2}/i.test(l) || 
                         /^[0-9]{1,2}:[0-9]{2}(?:\s*(?:AM|PM))?/i.test(l) ||
                         /^(?:Yesterday|Today)/i.test(l);
    if (isDateOrTime) {
      linesToMove.push(cleanLines[i]);
      moveCount++;
    } else {
      break;
    }
  }

  if (moveCount > 0) {
    cleanLines.splice(0, moveCount);
    cleanLines.push(...linesToMove);
    cleanText = cleanLines.join('\n');
  }

  const result: ParsedSMS = {
    transaction_type: "unknown",
    amount: null,
    currency: null,
    sender_name: null,
    receiver_name: null,
    phone_number: null,
    transaction_id: null,
    date: null,
    time: null,
    balance: null,
    fee: null,
    provider: null,
    confidence_score: 0.0,
    raw_message: cleanText
  };

  const lowerText = cleanText.toLowerCase();

  // Require at least one digit in TID to avoid matching plain English words like "ID number" or "ID card"
  const hasTIDPattern = /(?:\b(?:Transaction number|Transaction ID|Trans ID|Txn ID|Id de transacci[oó]n|ID transa[cç][aã]o|R[eé]f[eé]rence|Reference|TxID|Txn|TID|Ref|R[eé]f|ID)\b)\s*[:\-\.]?\s*(?=[A-Za-z0-9.\-]*\d)[A-Za-z0-9]{3,}/i.test(lowerText);
  const hasStrongTxnKeyword = /(?:was successful|\bsuccessful\b|has been completed|you have received|you have sent|you have bought|you have recharged|you have transferred|transferred\s+(?:from|to|into)\b|\bsent\s+(?:ugx|kes|rwf|tzs|ngn|usd|eur|gbp|zar|ghs|xof|xaf|ush|ushs|ksh|shs|[\$€£₦])|\breceived\s+(?:ugx|kes|rwf|tzs|ngn|usd|eur|gbp|zar|ghs|xof|xaf|ush|ushs|ksh|shs|[\$€£₦])|cash deposit of|\bcash\s*in\b|\bcash\s*out\b|payment of|\bpaid\s+to\b|\bpaid\b|\bwithdrawn\s+from\b|\bwithdrawn\b|\bdeposited\b|\bcredited\b|\bdebited\b|\bdeducted\b|\bapproved\b)/i.test(lowerText);

  // Explicitly ignore initiation messages (e.g. Airtel withdrawal secret code, MTN withdrawal requests)
  if (
    (/\binitiated\b/i.test(lowerText) && /\bsecret code\b/i.test(lowerText)) ||
    (/\brequested a withdrawal\b/i.test(lowerText) && /\bauthorize\b/i.test(lowerText)) ||
    /\bselect My Approvals\b/i.test(lowerText) ||
    /\bnever share this code\b/i.test(lowerText) ||
    /\buse code \d+ to send\b/i.test(lowerText)
  ) {
    return null;
  }

  // Explicitly ignore promotional, marketing, and lottery messages unless it carries a verified TID or strong txn keyword
  if (
    /(you have won|to unlock|offer only|extra data|\bbonus\b|promotional|\bpromo\b|win up to|sweepstakes|lucky winner|dear customer, claim|free gift|reward|special offer|renew now|renew your|subscribed to|you have subscribed|recharged (?:with|your)|get \d+\s*(?:gb|mb|sms|min|mins|minutes|sec)|great news!|is now available|available again|bundle at only|to activate|skip the hassle|pay using momo|no charges on payments|dnd\*\d+|boda rider|never has.*change|reminder:|will be collected|to repay|repay and avoid|late payment fee|having money problems|loans from|total up to|resolve your financial issues|onelink.me|valid for \d+\s*(?:hour|hours|day|days)|check your volume|subscribed to daily|\d+min,\d+mb,\d+sms|big savings|aliexpress|instant off|virtual card|download ayoba|just bought you)/i.test(lowerText) ||
    (/\bdial\s*\*(\d+)/i.test(lowerText) && !hasStrongTxnKeyword)
  ) {
    if (!hasTIDPattern && !hasStrongTxnKeyword) {
      return null;
    }
  }

  // Explicitly ignore non-transactional messages like data quota warnings
  if (
    /(data quota|consumed.*data|mb remaining|gb remaining|renew.*bundle|recharge today|dial \d*\*\d+|select option)/i.test(lowerText) && 
    !(hasTIDPattern || hasStrongTxnKeyword || /\b(recharged|payment|paid|received|sent|transferred|transfer|reçu|envoy[eé]|pay[eé]|pokea|tuma|lipa|recebido|enviado|buy\s+airtime|bought\s+airtime|purchase|spend|spent|withdraw|withdrawn|deposit|deposited|cash|credited|debited|deducted)\b/i.test(lowerText))
  ) {
    return null;
  }

  // 1. Transaction Type Detection using primary action text (promo footers stripped)
  const primaryLower = extractPrimaryActionText(lowerText);

  if (/\b(commission|kamisheni|comiss[aã]o|comisi[oó]n)\b/i.test(primaryLower)) {
    result.transaction_type = "commission";
  }
  else if (
    /\bdeducted\b/i.test(primaryLower) &&
    !/\b(?:received|credited|pokea|imepokelewa|re[cç]u|recebido|recibido)\b/i.test(primaryLower)
  ) {
    if (/\b(?:to\s+buy\s+airtime|for\s+airtime|buy\s+airtime|bought\s+airtime|airtime\s+(?:purchase|top[\s\-]?up|recharge))\b/i.test(primaryLower)) {
      result.transaction_type = "airtime_bought";
    } else {
      result.transaction_type = "sent";
    }
  }
  else if (/\b(airtime|data\s+bundle|voice\s+bundle|bundles?|recharge|recharged|muda\s+wa\s+maongezi|recarga|top[\s\-]?up|cr[eé]dit\s+(?:t[eé]l[eé]phonique|mobile|appel|de\s+communication)|airtime\s+credit|forfait)\b/i.test(primaryLower)) {
    if (/\b(sold|sale|vendu|uzwa|vendido)\b/i.test(primaryLower)) {
      result.transaction_type = "airtime_sold";
    } else {
      result.transaction_type = "airtime_bought";
    }
  }
  else if (
    /\btransferred\b[^.]*\bfrom\s+(?:your\s+)?mokash\b/i.test(primaryLower) ||
    (/\btransferred\b[^.]*\bfrom\s+your\b/i.test(primaryLower) && !/\bto\s+[a-z0-9]/i.test(primaryLower))
  ) {
    result.transaction_type = "received";
  }
  else {
    // Match earliest primary transaction verb so trailing mentions (e.g. "Tax deducted") never override "Received"
    const candidates: Array<{ type: ParsedSMS["transaction_type"]; regex: RegExp; priorityBonus?: number }> = [
      { type: "deposit", regex: /\b(cash[\s\-]?deposit|cash[\s\-]?in|deposited|deposit|weka|d[eé]p[oô]t|deposito)\b/i, priorityBonus: -10 },
      { type: "withdrawal", regex: /\b(withdrawn|withdraw|withdrawal|cash[\s\-]?out|retrait|retir[eé]|toa|imetolewa|idimbulwa|levantamento|retirado|retiro|saque)\b/i },
      { type: "received", regex: /\b(received|credited|pokea|imepokelewa|re[cç]u|recebido|recibido)\b/i },
      { type: "sent", regex: /\b(sent|paid|debited|deducted|bill|purchase|transferred|transfer|envoy[eé]|transfert|tuma|imetumwa|enviado|transferencia|pago|pagamento|pagado|trasferimento|payment|entrega|buy|bought|spend|spent|pay|paying)\b/i },
    ];

    let bestType: ParsedSMS["transaction_type"] = "unknown";
    let bestScore = Infinity;

    for (const c of candidates) {
      const m = c.regex.exec(primaryLower);
      if (m && m.index !== undefined) {
        const score = m.index + (c.priorityBonus ?? 0);
        if (score < bestScore) {
          bestScore = score;
          bestType = c.type;
        }
      }
    }

    if (bestType !== "unknown") {
      result.transaction_type = bestType;
    } else if (/\bcash\b/i.test(primaryLower)) {
      result.transaction_type = "unknown";
    } else if (/\bto\s+[A-Za-z]+/.test(primaryLower)) {
      result.transaction_type = "sent";
    } else if (/\bfrom\s+[A-Za-z]+/.test(primaryLower)) {
      result.transaction_type = "received";
    }
  }

  // 2. Global Currency Detection
  const isoCodes = "AED|AFN|ALL|AMD|ANG|AOA|ARS|AUD|AWG|AZN|BAM|BBD|BDT|BGN|BHD|BIF|BMD|BND|BOB|BRL|BSD|BTN|BWP|BZD|CAD|CDF|CHF|CLP|CNY|COP|CRC|CUP|CVE|CZK|DJF|DKK|DOP|DZD|EGP|ERN|ETB|EUR|FJD|FKP|GBP|GEL|GHS|GIP|GMD|GNF|GTQ|GYD|HKD|HNL|HRK|HTG|HUF|IDR|ILS|INR|IQD|IRR|ISK|JMD|JOD|JPY|KES|KGS|KHR|KMF|KPW|KRW|KWD|KYD|KZT|LAK|LBP|LKR|LRD|LSL|LYD|MAD|MDL|MGA|MKD|MMK|MNT|MOP|MRU|MUR|MVR|MWK|MXN|MYR|MZN|NAD|NGN|NIO|NOK|NPR|NZD|OMR|PAB|PEN|PGK|PHP|PKR|PLN|PYG|QAR|RON|RSD|RUB|RWF|SAR|SBD|SCR|SDG|SEK|SGD|SHP|SLL|SOS|SRD|SSP|STN|SYP|SZL|THB|TJS|TMT|TND|TOP|TRY|TTD|TWD|TZS|UAH|UGX|USD|UYU|UZS|VES|VND|VUV|WST|XAF|XCD|XOF|XPF|YER|ZAR|ZMW|ZWL";
  const symbols = "\\$|€|£|¥|₦|₹|₽|₩|₪|₫|฿|¢";
  const aliases = "UGShs|UGSh|UShs|USh|Kshs|Ksh|Tshs|Tsh|Shs|UG shs|FCFA|CFA|Fr|Le|R";
  
  const textCurrencies = `${isoCodes}|${aliases}`;
  
  const currencyMatch = cleanText.match(new RegExp(`\\b(${textCurrencies})\\b`, 'i')) || cleanText.match(new RegExp(`(${symbols})`, 'i'));
  if (currencyMatch) result.currency = currencyMatch[1].toUpperCase();

  // Helper to clean numbers (remove spaces, and handle international comma/dot decimals)
  const cleanNumber = (str: string) => {
    const cleanStr = str.replace(/[ ]/g, '');
    let parsedString = cleanStr;

    const lastCommaIndex = cleanStr.lastIndexOf(',');
    const lastDotIndex = cleanStr.lastIndexOf('.');

    if (lastCommaIndex > lastDotIndex) {
      // Comma is the decimal separator (e.g., 1.234,56 or 1234,56)
      if (lastDotIndex > -1) {
        parsedString = cleanStr.replace(/\./g, '').replace(',', '.');
      } else {
        const parts = cleanStr.split(',');
        if (parts.length > 1 && parts[parts.length - 1].length === 3) {
          parsedString = cleanStr.replace(/,/g, '');
        } else {
          parsedString = cleanStr.replace(',', '.');
        }
      }
    } else if (lastDotIndex > lastCommaIndex) {
      if (lastCommaIndex > -1) {
        parsedString = cleanStr.replace(/,/g, '');
      } else {
        parsedString = cleanStr;
      }
    } else {
      parsedString = cleanStr.replace(/[,. ]/g, '');
    }

    return parseFloat(parsedString) || 0;
  };

  // 4. Transaction ID (Extracted Early for Masking; must contain at least one digit)
  const tidMatch = cleanText.match(/(?:\b(?:Transaction number|Transaction ID|Trans ID|Txn ID|Id de transacci[oó]n|ID transa[cç][aã]o|R[eé]f[eé]rence|Reference|TxID|Txn|TID|Ref|R[eé]f|ID)\b)\s*[:\-\.]?\s*(?=[A-Za-z0-9.\-]*\d)([A-Za-z0-9]+(?:[\.\-][A-Za-z0-9]+)*)/i);
  let tid = tidMatch ? tidMatch[1].trim() : null;
  if (tid) {
    // Strip common attached words due to missing spaces (e.g. 140351527103.Send or 70313.Ref)
    tid = tid.replace(/\.(?:Send|View|Dial|Ref).*$/i, '').replace(/\.$/, '');
    if (/\d/.test(tid) && tid.length >= 3) {
      result.transaction_id = tid;
    }
  }

  // 5. Amount Extraction
  const amountRegex = new RegExp(
    `(?:\\b(?:${textCurrencies})|${symbols})\\s*(\\d(?:[\\d, \\.]*\\d)?)|(\\d(?:[\\d, \\.]*\\d)?)\\s*(?:(?:${textCurrencies})\\b|${symbols})`, 
    'i'
  );
  const fallbackAmountRegex = /\b(?:amount|amt|cash deposit of|cash in|paid|pay|received|sent|transferred|withdrawn|withdraw|montant|somme|kiasi|valor|cantidad|pokea|weka|toa|tuma|reçu|recu|dépôt|depot|retrait|envoyé|envoye|recebido|deposito|levantamento|enviado|buy|bought|spend|spent|cash|credited|debited)[:\s.,\-]*([A-Za-z]{2,4}(?:\s*shs)?)?[:\s.,\-]*(\d(?:[\d,.\s]*\d)?)/i;
  
  let textForAmount = cleanText;

  // Mask known secondary amounts (fee, tax, balance) using word boundaries & short non-sentence gaps
  // Note: Never include "Amt" in balPattern since "Amt:" is the primary transaction amount!
  const feePattern = /\b(?:Fee|Fees|Charge|Charges|Cost|Tax|Taxes|Taxa|Taxe)\b[^\d\n.;]{0,20}(\d(?:[\d, \.]*\d)?)/gi;
  const balPattern = /\b(?:New\s+balance|Available\s+balance|MoKash\s+account\s+balance|MoKash\s+balance|Account\s+balance|Balance|Bal)\b[^\d\n.;]{0,20}(\d(?:[\d, \.]*\d)?)/gi;
  
  textForAmount = textForAmount.replace(feePattern, " SECONDARY_AMT_MATCH ");
  textForAmount = textForAmount.replace(balPattern, " SECONDARY_AMT_MATCH ");

  if (result.transaction_id) {
    textForAmount = textForAmount.replace(result.transaction_id, "XXXXX");
  }
  
  const amountMatch = textForAmount.match(amountRegex) || textForAmount.match(fallbackAmountRegex);
  
  if (amountMatch) {
    const val = amountMatch[2] || amountMatch[1];
    result.amount = cleanNumber(val);
    
    if (amountMatch.length > 2 && amountMatch[1] && /[A-Z]{2,4}/i.test(amountMatch[1]) && !result.currency) {
      result.currency = amountMatch[1].toUpperCase();
    }
  }

  // 6. Name Detection
  const nameCaptureRegex = /([A-Za-z0-9\s,\-']+?)(?=\.|\s+(?:Bal|Balance|TID|Txn|TxId|ID|Ref|on|at|Charge|Fee|New|Date|$))/i;
  
  const extractName = (source: string) => {
    if (!source) return null;
    let name = source.trim();
    
    name = name.replace(/^(?:\+?\d{8,15}\b|(?:\+?256|\+?\d{1,4})?\d{9,12}\b)[,\s.\-]*/i, '').trim();
    name = name.replace(/[,\s.\-]+(?:\+?\d{8,15}\b|(?:\+?256|\+?\d{1,4})?\d{9,12}\b|\d{3,6})\s*$/i, '').trim();
    name = name.replace(/,/g, ' ').trim().replace(/\s+/g, ' ');

    const words = name.split(' ');
    const half = Math.floor(words.length / 2);
    if (words.length > 1 && words.length % 2 === 0) {
      const firstHalf = words.slice(0, half).join(' ');
      const secondHalf = words.slice(half).join(' ');
      if (firstHalf.toLowerCase() === secondHalf.toLowerCase()) {
        name = firstHalf;
      }
    }

    name = name.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    name = name.replace(/[.,;:!)\]}]+$/, '');

    if (!/[A-Z]/i.test(name) || name.trim().length < 2 || /^\d+$/.test(name.trim())) return null;
    if (
      /\b(?:pay|borrow|invest|airtime|balance|fee|charge)\b/i.test(name) ||
      /^(?:your\s+)?(?:mobile\s+money\s+account|mokash\s+account|momo\s+account|bank\s+account|wallet|account)$/i.test(name.trim())
    ) {
      return null;
    }

    return name.trim();
  };

  const fromMatchContext = cleanText.match(new RegExp(`(?:\\b(?:from|de|mutu|kutoka|reçu de|recebido de|recibido de|paid by|sent by)\\b)\\s+${nameCaptureRegex.source}`, 'i'));
  const toMatchContext = cleanText.match(new RegExp(`(?:\\b(?:to|pour|para|kwa|envoy[eé] [aà]|enviado para|paid to|sent to)\\b)\\s+${nameCaptureRegex.source}`, 'i'));
  const reasonMatchContext = cleanText.match(new RegExp(`(?:\\b(?:Reason|Message|For)\\b)\\s*:\\s*${nameCaptureRegex.source}`, 'i'));

  if (fromMatchContext) result.sender_name = extractName(fromMatchContext[1]);
  if (toMatchContext) result.receiver_name = extractName(toMatchContext[1]);

  if (!result.receiver_name && result.transaction_type === "sent") {
    const bodyWithoutGreeting = cleanText.replace(/^(?:y'ello|confirmed|hello|dear\s+customer)[.,:\s]+/i, '');
    const deductedByMatch = bodyWithoutGreeting.match(/(?:^|[.\n]\s*)([A-Za-z0-9][A-Za-z0-9\s&.,'\-]{1,60}?)\s+has\s+deducted\b/i);
    if (deductedByMatch) {
      result.receiver_name = extractName(deductedByMatch[1]);
    }
  }
  
  if (reasonMatchContext) {
    const reasonName = extractName(reasonMatchContext[1]);
    if (reasonName) {
       if (result.transaction_type === "received" || result.transaction_type === "deposit") {
         if (!result.sender_name || result.sender_name.toLowerCase().includes("money") || result.sender_name.toLowerCase().includes("bank")) {
           result.sender_name = reasonName;
         }
       } else if (result.transaction_type === "sent" || result.transaction_type === "withdrawal") {
         if (!result.receiver_name || result.receiver_name.toLowerCase().includes("money") || result.receiver_name.toLowerCase().includes("bank")) {
           result.receiver_name = reasonName;
         }
       }
    }
  }

  // 6b. Phone Number Extraction
  const phoneRegex = /(?:\+|00)\d{8,15}\b|\b(?:256|254|255|234|27|44|1)[73489]\d{8}\b|\b0[73489]\d{8}\b/g;
  
  const findPhoneInContext = (context: string | undefined | null) => {
    if (!context) return null;
    
    const localPhoneRegex = new RegExp(phoneRegex.source, 'g');
    let match;
    
    while ((match = localPhoneRegex.exec(context)) !== null) {
      const phone = match[0].trim();
      if (result.amount && phone.includes(result.amount.toString())) continue;
      if (result.transaction_id && result.transaction_id.includes(phone)) continue;
      
      return phone;
    }
    return null;
  };

  const phoneInFrom = findPhoneInContext(fromMatchContext?.[1]);
  const phoneInTo = findPhoneInContext(toMatchContext?.[1]);
  
  if (phoneInFrom) {
    result.phone_number = phoneInFrom;
  } else if (phoneInTo) {
    result.phone_number = phoneInTo;
  } else {
    let match;
    phoneRegex.lastIndex = 0;
    while ((match = phoneRegex.exec(cleanText)) !== null) {
      const phone = match[0].trim();
      const cleanPhone = phone.replace(/[^\d]/g, '');
      if (!result.transaction_id || !result.transaction_id.includes(cleanPhone)) {
        result.phone_number = phone;
        break;
      }
    }
  }

  // 7. Date & Time (support 1 or 2 digit days/hours like 9:46 AM or 0:02 PM)
  const dateMatch = cleanText.match(/\b(\d{1,2}[-/\s.]\d{1,2}[-/\s.]\d{4}|\d{4}[-/\s.]\d{1,2}[-/\s.]\d{1,2}|\d{1,2}[-/\s.][A-Za-z]{3,9}[-/\s.]\d{4}|\d{1,2}[-/]\d{1,2}[-/]\d{2})\b/);
  if (dateMatch) result.date = dateMatch[1];

  const timeMatch = cleanText.match(/\b(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?)\b/);
  if (timeMatch) result.time = timeMatch[1];

  // 8. Balance (allow single digit like "Bal UGX 1", do not match "Amt")
  const balMatch = cleanText.match(/\b(?:New\s+balance|Available\s+balance|MoKash\s+account\s+balance|MoKash\s+balance|Account\s+balance|Balance|Bal)\b[^\d\n.;]{0,20}(\d(?:[\d, \.]*\d)?)/i);
  if (balMatch) result.balance = cleanNumber(balMatch[1]);

  // 9. Fee
  const feeMatch = cleanText.match(/\b(?:Fee|Fees|Charge|Charges|Cost|Tax|Taxes)\b[^\d\n.;]{0,20}(\d(?:[\d, \.]*\d)?)/i);
  if (feeMatch) result.fee = cleanNumber(feeMatch[1]);

  // 10. Provider Detection (Global scope)
  let foundProvider = null;

  if (address && !/^\+?[\d\s-]+$/.test(address)) {
    foundProvider = normalizeProviderName(address);
  }

  if (!foundProvider) {
    const providerMatch = cleanText.match(/\b(M-Pesa|Orange Money|bKash|Paytm|MTN|MoKash|Airtel|Safaricom|MoMo|HaloPesa|Tigo|Vodafone|Ecocash|Telecel|Wave|Chipper|Zamtel|Sasapay|Opay|Palmpay|PhonePe|Google Pay|GPay|Apple Pay|Zelle|Venmo|Cash App|Revolut)\b/i);
    const genericProviderMatch = cleanText.match(/(?:from|via)\s+([a-zA-Z0-9\s]+?)(?:\s+mobile\s+money|\s+money|\s+cash|\s+m-pesa|\s+m-shwari|\s+bank)/i);
    
    if (providerMatch) {
      foundProvider = normalizeProviderName(providerMatch[1]);
    } else if (genericProviderMatch) {
      foundProvider = normalizeProviderName(genericProviderMatch[1]);
    }
  }

  result.provider = foundProvider;

  // 11. Confidence Score Calculation
  const fieldsToScore = [
    'transaction_type', 'amount', 'currency', 'sender_name', 
    'receiver_name', 'phone_number', 'transaction_id', 
    'date', 'time', 'balance', 'fee', 'provider'
  ];
  
  let validFields = 0;
  fieldsToScore.forEach(field => {
    if (result[field as keyof ParsedSMS] !== null && result[field as keyof ParsedSMS] !== 'unknown') {
      validFields++;
    }
  });

  result.confidence_score = parseFloat((validFields / fieldsToScore.length).toFixed(2));

  if (result.amount === null || result.amount === 0) {
    return null;
  }

  if (result.transaction_type === 'unknown') {
    if (result.transaction_id && result.amount !== null) {
      if (result.fee && result.fee > 0) {
        result.transaction_type = 'withdrawal';
      }
    } else {
      return null;
    }
  }

  return result;
}

export function parseTransactionDate(dateStr?: string | null, timeStr?: string | null): string {
  if (!dateStr) return new Date().toISOString();

  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;

  const trimmedDate = dateStr.trim();
  const numericMatch = trimmedDate.match(/^(\d{1,4})[-/.\s](\d{1,2})[-/.\s](\d{2,4})$/);
  if (numericMatch) {
    const p1 = parseInt(numericMatch[1], 10);
    const p2 = parseInt(numericMatch[2], 10);
    const p3 = parseInt(numericMatch[3], 10);

    if (numericMatch[1].length === 4) {
      // YYYY-MM-DD
      year = p1;
      month = p2;
      day = p3;
    } else {
      // DD-MM-YYYY or DD/MM/YY
      day = p1;
      month = p2;
      year = p3 < 100 ? 2000 + p3 : p3;
    }
  } else {
    const cleanDate = trimmedDate.replace(/\//g, '-');
    const fallbackParsed = new Date(`${cleanDate}${timeStr ? ' ' + timeStr : ''}`);
    if (!isNaN(fallbackParsed.getTime())) {
      return fallbackParsed.toISOString();
    }
    return new Date().toISOString();
  }

  let hour = 12;
  let minute = 0;
  let second = 0;

  if (timeStr) {
    const tMatch = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?$/);
    if (tMatch) {
      hour = parseInt(tMatch[1], 10);
      minute = parseInt(tMatch[2], 10);
      second = tMatch[3] ? parseInt(tMatch[3], 10) : 0;
      const meridiem = tMatch[4]?.toUpperCase();
      if (meridiem === 'PM') {
        if (hour === 0) hour = 12; // e.g. 0:02 PM -> 12:02
        else if (hour < 12) hour += 12;
      } else if (meridiem === 'AM') {
        if (hour === 12) hour = 0;
      }
    }
  }

  const constructed = new Date(year, month - 1, day, hour, minute, second);
  if (!isNaN(constructed.getTime())) {
    return constructed.toISOString();
  }

  return new Date().toISOString();
}

export function extractMultipleTransactions(text: string): ParsedSMS[] {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l);
  const results: ParsedSMS[] = [];
  
  let currentBlock: string[] = [];
  let foundTIDs = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    
    // Pattern to detect start of a new message/transaction block
    const isDate = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[, ]|^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[, ]*[0-9]{1,2}/i.test(line);
    const isKeyword = /^(?:SENT|RECEIVED|CASH|DEPOSIT|WITHDRAWAL|TRANSFER|PAYMENT|YOU HAVE|TRANSFERRED|PAID|AMOUNT|CONFIRM|Y'ELLO|HELLO|MSG:|POKEA|REÇU|RECU|RECEBIDO|RECIBIDO|WEKA|DÉPÔT|DEPOT|DEPOSITO|RETRAIT|RETIRÉ|RETIRE|TOA|LEVANTAMENTO|RETIRADO|RETIRO|SAQUE|ENVOYÉ|ENVOYE|TUMA|ENVIADO|TRANSFERENCIA|PAGO|PAGAMENTO|PAGADO|TRASFERIMENTO|AIRTIME|BUNDLE|RECHARGE|CRÉDIT|CREDIT|MUDA|RECARGA|COMMISSION|KAMISHENI|COMISSAO|COMISIÓN|COMISION|BUY|BOUGHT|SPEND|SPENT|CREDITED|DEBITED)/i.test(line) ||
      /^.*(?:TID|TxId|Txn|Txn ID|Ref|Reference|ID|Transaction number|Amount)/i.test(line);
    
    // Also consider it a keyword block start if there's a currency symbol at the start
    const isCurrencyKeyword = /^(?:\$|€|£|¥|₦|₹|₽|₩|₪|₫|฿|¢|Ksh|Shs|UG shs|[A-Z]{3})\s*\d/i.test(line);
    
    const blockHasActionWord = currentBlock.some(l => 
      /^(?:SENT|RECEIVED|CASH|DEPOSIT|WITHDRAWAL|TRANSFER|PAYMENT|YOU HAVE|TRANSFERRED|PAID|AMOUNT|CONFIRM|Y'ELLO|HELLO|MSG:|POKEA|REÇU|RECU|RECEBIDO|RECIBIDO|WEKA|DÉPÔT|DEPOT|DEPOSITO|RETRAIT|RETIRÉ|RETIRE|TOA|LEVANTAMENTO|RETIRADO|RETIRO|SAQUE|ENVOYÉ|ENVOYE|TUMA|ENVIADO|TRANSFERENCIA|PAGO|PAGAMENTO|PAGADO|TRASFERIMENTO|AIRTIME|BUNDLE|RECHARGE|CREDIT|CRÉDIT|MUDA|RECARGA|COMMISSION|KAMISHENI|COMISSAO|COMISIÓN|COMISION|BUY|BOUGHT|SPEND|SPENT|CREDITED|DEBITED)/i.test(l) || 
      /\b(?:TID|TxId|Txn|Txn ID|Ref|R[eé]f|Reference|ID|Transaction number|Transferred|Paid|Received|Sent|Deposit|Withdraw|Pokea|Reçu|Recu|Recebido|Recibido|Weka|Dépôt|Depot|Deposito|Retrait|Retiré|Retire|Toa|Levantamento|Retirado|Retiro|Saque|Envoyé|Envoye|Tuma|Enviado|Transferencia|Pago|Pagamento|Pagado|Trasferimento|Buy|Bought|Spend|Spent|Credited|Debited|Amount|Bal|Balance|Fee|Charge)\b/i.test(l) ||
      /\b(?:\$|€|£|¥|₦|₹|₽|₩|₪|₫|฿|¢)\s*\d\b/.test(l) ||
      /\b(?:UGX|KES|RWF|TZS|NGN|USD|EUR|GBP|ZAR|GHS|XOF|XAF|KSH|SHS|UG SHS|[A-Z]{3})\s*\d\b/i.test(l)
    );
    
    if (currentBlock.length > 0 && blockHasActionWord && (isDate || isKeyword || isCurrencyKeyword)) {
       const parsed = parseMoMoSMS(currentBlock.join('\n'));
       if (parsed && parsed.amount && parsed.transaction_type) {
         if (!parsed.transaction_id || !foundTIDs.has(parsed.transaction_id)) {
           // We allow 'unknown' if it has a transaction ID
           if (parsed.transaction_type !== "unknown" || parsed.transaction_id) {
             results.push(parsed);
             if (parsed.transaction_id) foundTIDs.add(parsed.transaction_id);
           }
         }
       }
       currentBlock = [];
    }
    
    currentBlock.push(line);
  }
  
  if (currentBlock.length > 0) {
    const parsed = parseMoMoSMS(currentBlock.join('\n'));
    if (parsed && parsed.amount && parsed.transaction_type) {
      if (!parsed.transaction_id || !foundTIDs.has(parsed.transaction_id)) {
        if (parsed.transaction_type !== "unknown" || parsed.transaction_id) {
          results.push(parsed);
        }
      }
    }
  }
  
  if (results.length === 0) {
    const fallback = parseMoMoSMS(text);
    if (fallback && fallback.amount) {
      if (fallback.transaction_type !== "unknown" || fallback.transaction_id) {
        results.push(fallback);
      }
    }
  }
  
  return results;
}

