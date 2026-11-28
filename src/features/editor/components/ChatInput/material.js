import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { parseResponse, applyDiffs } from '@/features/editor/lib/diffParser.js';
import { formatAiTabWorkspace } from '@/features/editor/lib/aiTabProtocol.js';

import { systemInstruction as diffSystemInstruction, getSqlEditSystemInstruction } from '@/features/editor/lib/aiPrompt.js';
export { diffSystemInstruction };

// Cost controls: keep output bounded and disable/minimize model reasoning where supported.
const DEFAULTS = Object.freeze({
    threshold: 0.75,
    temperature: 0.2,
    maxOutputTokens: 4096,
});

export function buildGeminiGenerationConfig(model, { temperature = DEFAULTS.temperature, maxOutputTokens = DEFAULTS.maxOutputTokens, systemInstruction = diffSystemInstruction } = {}) {
    const isGemini3 = /^gemini-3(?:[.-]|$)/.test(String(model || ''));

    if (isGemini3) {
        // Gemini 3.8 Flash rejects MINIMAL, as do Gemini 3 Pro models.
        // Other listed Gemini 3 Flash models support the lower reasoning level.
        const requiresLowThinking = model === 'gemini-3.8-flash' || String(model).includes('-pro');
        return {
            systemInstruction,
            maxOutputTokens,
            thinkingConfig: {
                thinkingLevel: requiresLowThinking ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
            },
        };
    }

    return {
        systemInstruction,
        temperature,
        maxOutputTokens,
        // Gemini 2.5 Pro cannot disable thinking; 128 is its minimum budget.
        thinkingConfig: { thinkingBudget: model === 'gemini-2.5-pro' ? 128 : 0 },
    };
}

export const geminiCode = async (sqlInput, prompt, model, key, options = {}) => {
    const { threshold = DEFAULTS.threshold, temperature = DEFAULTS.temperature, maxOutputTokens = DEFAULTS.maxOutputTokens, tabWorkspace = null, repairReason = null, signal } = options;

    try {
        const ai = new GoogleGenAI({ apiKey: key });

        const response = await ai.models.generateContent({
            model,
            // In tab mode the workspace JSON is authoritative. The combined SQL
            // is still passed as `suggestedCode` for compatibility, but the AI
            // must answer with tab-local XML operations.
            contents: `${
                tabWorkspace
                    ? `User request: ${prompt}\n\nCurrent tab workspace (authoritative):\n${formatAiTabWorkspace(tabWorkspace)}`
                    : `User request: ${prompt}\n\nCurrent SQL:\n${sqlInput}`
            }${repairReason ? `\n\n${repairReason}` : ''}`,
            config: {
                ...buildGeminiGenerationConfig(model, { temperature, maxOutputTokens, systemInstruction: getSqlEditSystemInstruction(Boolean(tabWorkspace)) }),
                ...(signal && { abortSignal: signal }),
            },
        });

        if (!response?.text) {
            throw new Error('No response from Gemini API');
        }

        const rawResponse = response.text.trim();
        const { hasDiffs, diffs, hasTabChanges, tabChanges, explanation } = parseResponse(rawResponse);

        if (hasTabChanges) {
            return {
                success: true,
                isConversational: false,
                suggestedCode: sqlInput,
                tabChanges,
                explanation,
                diffs: [],
            };
        }

        // No <diffs> block → conversational response, return SQL unchanged.
        if (!hasDiffs) {
            return {
                success: true,
                isConversational: true,
                suggestedCode: sqlInput,
                tabChanges: null,
                explanation,
                diffs: [],
            };
        }

        const result = applyDiffs(sqlInput, diffs, threshold);

        return {
            success: result.success,
            isConversational: false,
            suggestedCode: result.result,
            tabChanges: null,
            explanation,
            diffs,
            applied: result.applied,
            failed: result.failed,
            stats: result.stats,
        };
    } catch (error) {
        throw new Error(error.message || 'Unknown error');
    }
};
