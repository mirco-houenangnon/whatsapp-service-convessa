/**
 * webhookSigner.ts — Signature HMAC SHA-256 des webhooks sortants pour garantir l'authenticité.
 */

import { createHmac } from 'crypto'
import { config } from '../config.js'

/**
 * Génère une signature HMAC SHA-256 du payload webhook.
 * Le tenant peut vérifier l'authenticité du webhook en recalculant cette signature.
 * 
 * @param payload - L'objet JSON du webhook
 * @returns La signature hexadécimale (64 caractères)
 */
export function signWebhookPayload(payload: unknown): string {
    const body = JSON.stringify(payload)
    const hmac = createHmac('sha256', config.webhook.secret)
    hmac.update(body)
    return hmac.digest('hex')
}

/**
 * Vérifie la signature d'un webhook entrant (si un tenant nous envoie confirmation).
 * Pas utilisé côté Convessa pour le moment, mais documenté pour les tenants.
 */
export function verifyWebhookSignature(payload: unknown, signature: string): boolean {
    const expected = signWebhookPayload(payload)
    // Comparaison time-safe pour éviter les timing attacks
    return timingSafeEqual(signature, expected)
}

function timingSafeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false
    let result = 0
    for (let i = 0; i < a.length; i++) {
        result |= a.charCodeAt(i) ^ b.charCodeAt(i)
    }
    return result === 0
}
