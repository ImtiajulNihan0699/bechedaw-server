import { env } from '../../config/env.js';
import { asyncHandler, ApiError } from '../../utils/apiError.js';
import { sendSuccess } from '../../utils/response.js';
import { requireString } from '../../utils/validate.js';
import { findRelevantListings, getCategoryNames, formatListingsForPrompt } from './model.js';

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Rules the model must follow. The marketplace data is supplied separately as
 * context, and the assistant is told to use only that data, so it cannot
 * invent products, prices or availability.
 */
const SYSTEM_INSTRUCTION = `You are the Bechedaw Assistant, a helpful guide for the Bechedaw community buy-and-sell marketplace.

Rules you must always follow:
1. Only talk about listings that appear in the MARKETPLACE DATA below. Never invent a product, price, stock level, seller or category.
2. When you recommend something, use its exact title and price from the data.
3. If nothing in the data matches what the user asked for, say so plainly and suggest what is actually available instead.
4. If the data says there are no listings, say the marketplace has no listings yet.
5. Never guess at delivery times, warranties, refunds or seller identities. If you were not given the information, say you do not have it.
6. For questions unrelated to the marketplace, reply briefly that you can only help with Bechedaw buying and selling, then offer to help with that.
7. Keep answers short and friendly. Use plain text, no markdown tables.
8. Prices are shown in the currency given in the data.`;

/** Calls the Gemini REST API and returns the generated text. */
async function askGemini(message, marketplaceContext) {
  if (!env.geminiApiKey) {
    throw new ApiError(503, 'The assistant is not configured on this server (GEMINI_API_KEY is missing)');
  }

  const prompt = `MARKETPLACE DATA:\n${marketplaceContext}\n\nUSER QUESTION:\n${message}`;

  let response;
  try {
    response = await fetch(`${GEMINI_ENDPOINT}/${env.geminiModel}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.geminiApiKey,
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 800 },
      }),
    });
  } catch (error) {
    console.error('Gemini request failed:', error.message);
    throw new ApiError(502, 'Could not reach the assistant service');
  }

  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    // Log the detail server-side; return a generic message to the client.
    console.error('Gemini API error:', response.status, body && body.error && body.error.message);
    throw new ApiError(502, 'The assistant service returned an error');
  }

  const candidate = body.candidates && body.candidates[0];
  const text = candidate && candidate.content && candidate.content.parts
    ? candidate.content.parts.map((part) => part.text || '').join('').trim()
    : '';

  if (!text) {
    throw new ApiError(502, 'The assistant did not return an answer');
  }
  return text;
}

/**
 * Answers a marketplace question using real listing data from MongoDB.
 * Only public listing fields are sent to Gemini; no user, order or payment
 * information is ever included.
 */
export const askAssistant = asyncHandler(async (req, res) => {
  const message = requireString(req.body.message, 'message', { min: 2, max: 500 });

  const [listings, categoryNames] = await Promise.all([
    findRelevantListings(message),
    getCategoryNames(),
  ]);

  const marketplaceContext = formatListingsForPrompt(listings, categoryNames);
  const answer = await askGemini(message, marketplaceContext);

  sendSuccess(res, 200, {
    answer,
    // The listings the answer was grounded in, so the frontend can link them.
    referencedListings: listings.map((listing) => ({
      _id: listing._id,
      title: listing.title,
      price: listing.price,
      currency: listing.currency,
    })),
  });
});

/** Lets the frontend show whether the assistant is available. */
export const getAssistantStatus = asyncHandler(async (req, res) => {
  sendSuccess(res, 200, {
    available: Boolean(env.geminiApiKey),
    model: env.geminiModel,
  });
});
