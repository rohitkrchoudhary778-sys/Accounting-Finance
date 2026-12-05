import { GoogleGenAI, Type } from '@google/genai';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const MODEL = 'gemini-4-hydrogen';

export async function extractStatementFromDocumentWithAI(params: {
  base64Data: string;
  mimeType: string;
  fileName: string;
}): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const ai = getGeminiClient();

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.base64Data,
          },
        },
        {
          text: `Extract every financial ledger or statement transaction row from "${params.fileName}".
Preserve exact Indian dates (DD-MM-YYYY), invoice/voucher/reference numbers, particulars/narration, debit, credit, and balance figures verbatim.
Never invent rows. Return strictly structured JSON.`,
        },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          transactions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                Date: { type: Type.STRING },
                VoucherNo: { type: Type.STRING },
                InvoiceNo: { type: Type.STRING },
                ReferenceNo: { type: Type.STRING },
                Particulars: { type: Type.STRING },
                Debit: { type: Type.STRING },
                Credit: { type: Type.STRING },
                Balance: { type: Type.STRING },
                Narration: { type: Type.STRING },
              },
            },
          },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    transactions?: Record<string, string>[];
  };
  const txns = Array.isArray(parsed.transactions) ? parsed.transactions : [];
  const headers = ['Date', 'VoucherNo', 'InvoiceNo', 'ReferenceNo', 'Particulars', 'Debit', 'Credit', 'Balance', 'Narration'];
  const rows = txns.map((t) => {
    const clean: Record<string, string> = {};
    headers.forEach((h) => {
      clean[h] = String(t[h] ?? '').trim();
    });
    return clean;
  });

  return { headers, rows };
}

export async function explainDiscrepancyWithAI(params: {
  companyName: string;
  reconciliationType: string;
  category: string;
  txnDate: string;
  referenceNo: string;
  particulars: string;
  internalAmount: string;
  externalAmount: string;
  differenceAmount: string;
  suggestedAction: string;
}): Promise<string> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: `You are a senior Indian Chartered Accountant assisting with financial ledger reconciliation.
Analyze this single reconciliation discrepancy concisely (max 120 words, plain professional prose, no markdown headings):
- Company: ${params.companyName}
- Scope: ${params.reconciliationType}
- Category: ${params.category}
- Date: ${params.txnDate}
- Reference: ${params.referenceNo || 'None'}
- Particulars: ${params.particulars}
- Internal Books Amount: ₹${params.internalAmount}
- External Statement Amount: ₹${params.externalAmount}
- Difference: ₹${params.differenceAmount}
- Deterministic Hint: ${params.suggestedAction}

Explain the most likely Indian accounting root causes (e.g. TDS deduction u/s 194C/194Q, GST credit note timing, period cutoff, bank clearing lag, duplicate entry) and exact verification steps for the accountant. Remind them that no books have been modified.`,
  });

  return (response.text ?? '').trim();
}

export async function generateFollowUpEmailDraftWithAI(params: {
  companyName: string;
  counterpartyName: string;
  reconciliationRef: string;
  period: string;
  discrepancies: {
    txnDate: string;
    referenceNo: string;
    particulars: string;
    category: string;
    internalAmount: string;
    externalAmount: string;
    differenceAmount: string;
  }[];
}): Promise<string> {
  const ai = getGeminiClient();
  const itemsText = params.discrepancies
    .slice(0, 15)
    .map(
      (d, idx) =>
        `${idx + 1}. Date: ${d.txnDate} | Ref: ${d.referenceNo || 'N/A'} | ${d.particulars} | Category: ${d.category} | Our Books: ₹${d.internalAmount} | Your Statement: ₹${d.externalAmount} | Variance: ₹${d.differenceAmount}`
    )
    .join('\n');

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: `Draft a polite, concise, audit-ready Indian business accounts reconciliation follow-up email.
Include a Subject line on the first line.
From Company: ${params.companyName}
To Counterparty: ${params.counterpartyName}
Reconciliation Ref: ${params.reconciliationRef}
Period: ${params.period}

Open Discrepancies:
${itemsText}

Request supporting invoice copies, credit notes, or ledger confirmation within 5 working days. Keep tone formal and direct.`,
  });

  return (response.text ?? '').trim();
}

export async function summarizeReconciliationWithAI(params: {
  companyName: string;
  reconciliationName: string;
  reconciliationType: string;
  period: string;
  accuracyPercent: string;
  matchedCount: number;
  proposedCount: number;
  unmatchedInternalCount: number;
  unmatchedExternalCount: number;
  matchedAmount: string;
  discrepancyAmount: string;
  topCategories: { category: string; count: number; totalDiff: string }[];
}): Promise<string> {
  const ai = getGeminiClient();
  const catText = params.topCategories
    .map((c) => `- ${c.category}: ${c.count} items (₹${c.totalDiff})`)
    .join('\n');

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: `Write a crisp 4-sentence executive finance manager summary for this reconciliation run (no fabricated metrics, use only the provided numbers):
Company: ${params.companyName}
Job: ${params.reconciliationName} (${params.reconciliationType})
Period: ${params.period}
Accuracy: ${params.accuracyPercent}%
Confirmed Matches: ${params.matchedCount} (₹${params.matchedAmount})
Proposed Matches Pending Review: ${params.proposedCount}
Unmatched Internal: ${params.unmatchedInternalCount}, Unmatched External: ${params.unmatchedExternalCount}
Total Discrepancy Variance: ₹${params.discrepancyAmount}
Category Breakdown:
${catText || 'No discrepancies'}`,
  });

  return (response.text ?? '').trim();
}
