/**
 * webhookDispatcher.ts - Service unifié d'envoi des webhooks multi-URL.
 *
 * Remplace à la fois :
 *   - notifyWebhook() dans send.ts
 *   - _callWebhook()  dans TenantManager.ts
 *
 * Pour un événement donné, récupère tous les webhooks actifs du tenant,
 * filtre par événement, et envoie en parallèle (fire-and-forget).
 * Chaque appel est loggé dans wa_webhook_logs.
 */

import { logger }                   from './logger.js'
import { listActiveTenantWebhooks } from '../db/TenantWebhookStore.js'
import { createWebhookLog }         from '../db/WebhookLogStore.js'
import { signWebhookPayload }       from './webhookSigner.js'
import type { WebhookEvent }        from '../db/TenantWebhookStore.js'

/**
 * Envoie l'événement à tous les webhooks actifs du tenant qui écoutent cet événement.
 * Fire-and-forget - ne bloque jamais l'appelant.
 */
export function dispatchWebhook(tenantId: string, event: WebhookEvent, payload: Record<string, unknown>): void {
    // Exécution asynchrone sans await - ne bloque pas l'appelant
    _dispatch(tenantId, event, { ...payload, event }).catch(err => {
        logger.warn({ component: 'WebhookDispatcher', tenantId, event, err }, 'Erreur dispatch webhook')
    })
}

async function _dispatch(tenantId: string, event: WebhookEvent, payload: Record<string, unknown>): Promise<void> {
    const webhooks = await listActiveTenantWebhooks(tenantId)

    // Filtrer par événement si le webhook a une liste d'événements spécifiques
    const targets = webhooks.filter(wh =>
        wh.events === null || wh.events.includes(event)
    )

    if (targets.length === 0) return

    // Envoyer en parallèle
    await Promise.allSettled(targets.map(wh => _callOne(tenantId, event, wh.url, payload)))
}

async function _callOne(
    tenantId: string,
    event:    WebhookEvent,
    url:      string,
    payload:  Record<string, unknown>
): Promise<void> {
    const startMs = Date.now()
    const { request } = await import('https')

    return new Promise<void>((resolve) => {
        try {
            const body      = JSON.stringify(payload)
            const signature = signWebhookPayload(payload)
            const urlObj    = new URL(url)

            const req = request({
                hostname: urlObj.hostname,
                port:     urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
                path:     urlObj.pathname + urlObj.search,
                method:   'POST',
                headers:  {
                    'Content-Type':         'application/json',
                    'Content-Length':       Buffer.byteLength(body),
                    'User-Agent':           'Convessa-Webhook/2.0',
                    'X-Convessa-Event':     event,
                    'X-Convessa-Signature': signature,
                    'X-Convessa-Delivery':  Date.now().toString(),
                },
                timeout: 10_000,
            }, (res) => {
                res.resume()
                const durationMs = Date.now() - startMs
                const statusCode = res.statusCode ?? 0
                const ok         = statusCode >= 200 && statusCode < 300
                createWebhookLog({
                    tenantId, event, url, statusCode,
                    status:       ok ? 'success' : 'failed',
                    durationMs,
                    errorMessage: ok ? null : `HTTP ${statusCode}`,
                })
                logger.info({ component: 'WebhookDispatcher', tenantId, event, url, statusCode, durationMs }, 'Webhook appelé')
                resolve()
            })

            req.on('timeout', () => {
                req.destroy()
                const durationMs = Date.now() - startMs
                createWebhookLog({ tenantId, event, url, statusCode: null, status: 'timeout', durationMs, errorMessage: 'Timeout (10s)' })
                logger.warn({ component: 'WebhookDispatcher', tenantId, event, url }, 'Webhook timeout')
                resolve()
            })

            req.on('error', (err) => {
                const durationMs = Date.now() - startMs
                createWebhookLog({ tenantId, event, url, statusCode: null, status: 'failed', durationMs, errorMessage: err.message })
                logger.warn({ component: 'WebhookDispatcher', tenantId, event, url, err }, 'Erreur webhook')
                resolve()
            })

            req.write(body)
            req.end()

        } catch (err: unknown) {
            const durationMs = Date.now() - startMs
            const msg = err instanceof Error ? err.message : 'Erreur inconnue'
            createWebhookLog({ tenantId, event, url, statusCode: null, status: 'failed', durationMs, errorMessage: msg })
            logger.warn({ component: 'WebhookDispatcher', tenantId, event, url, msg }, 'Erreur construction webhook')
            resolve()
        }
    })
}

/**
 * Test d'une URL de webhook spécifique (sans passer par la liste des webhooks actifs).
 * Retourne le résultat directement pour l'afficher à l'utilisateur.
 */
export async function testWebhookUrl(tenantId: string, url: string): Promise<{
    ok: boolean; statusCode: number | null; durationMs: number; message: string
}> {
    const startMs = Date.now()
    const payload = {
        event:     'webhook.test' as WebhookEvent,
        tenantId,
        message:   'Ceci est un message de test envoyé par Convessa pour vérifier votre webhook.',
        timestamp: new Date().toISOString(),
    }

    try {
        const { request } = await import('https')
        const body        = JSON.stringify(payload)
        const signature   = signWebhookPayload(payload)
        const urlObj      = new URL(url)

        return await new Promise((resolve) => {
            const req = request({
                hostname: urlObj.hostname,
                port:     urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
                path:     urlObj.pathname + urlObj.search,
                method:   'POST',
                headers:  {
                    'Content-Type':         'application/json',
                    'Content-Length':       Buffer.byteLength(body),
                    'User-Agent':           'Convessa-Webhook/2.0',
                    'X-Convessa-Event':     'webhook.test',
                    'X-Convessa-Signature': signature,
                    'X-Convessa-Delivery':  Date.now().toString(),
                },
                timeout: 8_000,
            }, (res) => {
                res.resume()
                const durationMs = Date.now() - startMs
                const statusCode = res.statusCode ?? 0
                const ok         = statusCode >= 200 && statusCode < 300
                createWebhookLog({ tenantId, event: 'webhook.test', url, statusCode, status: ok ? 'success' : 'failed', durationMs, errorMessage: ok ? null : `HTTP ${statusCode}` })
                resolve({ ok, statusCode, durationMs, message: ok ? 'Webhook joignable' : `HTTP ${statusCode}` })
            })

            req.on('timeout', () => {
                req.destroy()
                const durationMs = Date.now() - startMs
                createWebhookLog({ tenantId, event: 'webhook.test', url, statusCode: null, status: 'timeout', durationMs, errorMessage: 'Timeout (8s)' })
                resolve({ ok: false, statusCode: null, durationMs, message: 'Timeout - le webhook n\'a pas répondu en 8 secondes' })
            })

            req.on('error', (err) => {
                const durationMs = Date.now() - startMs
                createWebhookLog({ tenantId, event: 'webhook.test', url, statusCode: null, status: 'failed', durationMs, errorMessage: err.message })
                resolve({ ok: false, statusCode: null, durationMs, message: `Impossible de joindre le webhook : ${err.message}` })
            })

            req.write(body)
            req.end()
        })
    } catch (err: unknown) {
        const durationMs = Date.now() - startMs
        const msg = err instanceof Error ? err.message : 'Erreur inconnue'
        return { ok: false, statusCode: null, durationMs, message: msg }
    }
}
