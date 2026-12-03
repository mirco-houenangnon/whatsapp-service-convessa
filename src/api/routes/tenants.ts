

import { Router }              from 'express'
import qrcode                  from 'qrcode'
import { requireApiKey }       from '../middleware/auth.js'
import { requireFirebaseAuth } from '../middleware/firebaseAuth.js'
import { rateLimit }           from '../middleware/rateLimit.js'
import {
    createTenant,
    getTenantById,
    getTenantApiKey,
    getTenantByUserUid,
    updateTenantStatus,
    deleteTenant,
    listTenants,
}                               from '../../db/TenantStore.js'
import { listLoggedMessagesForTenant } from '../../db/MessageLogStore.js'
import { listWebhookLogsForTenant }    from '../../db/WebhookLogStore.js'
import {
    createTenantWebhook,
    getTenantWebhookById,
    listTenantWebhooks,
    updateTenantWebhookEntry,
    deleteTenantWebhook,
    ALL_EVENTS,
    type WebhookEvent,
}                                      from '../../db/TenantWebhookStore.js'
import { testWebhookUrl }             from '../../services/webhookDispatcher.js'
import { TenantManager }       from '../../whatsapp/TenantManager.js'
import { config }              from '../../config.js'
import { logger, maskPhone }   from '../../services/logger.js'

export function tenantsRouter(tenantManager: TenantManager): Router {
    const router = Router()

   
    router.post('/tenants', rateLimit, requireFirebaseAuth, async (req, res) => {
        const userUid = req.firebaseUser!.uid

        const { name, webhookUrl } = req.body as {
            name?:       unknown
            webhookUrl?: unknown
        }

        try {
            // ── Règle : un utilisateur = une seule session WhatsApp (peu importe la méthode de connexion) ──
            const existingForUser = await getTenantByUserUid(userUid)
            if (existingForUser) {
                // Compte révoqué → refus définitif, l'utilisateur doit contacter le support
                if (existingForUser.status === 'revoked') {
                    res.status(403).json({
                        success: false,
                        error: { code: 'SESSION_REVOKED', message: 'Votre session WhatsApp a été révoquée. Contactez le support.' },
                        tenantId: existingForUser.id,
                        status:   existingForUser.status,
                    })
                    return
                }

                // Compte déjà connecté → refus
                if (existingForUser.status === 'connected') {
                    res.status(409).json({
                        success: false,
                        error: { code: 'USER_ALREADY_HAS_SESSION', message: 'Votre session WhatsApp est déjà active.' },
                        tenantId: existingForUser.id,
                        status:   existingForUser.status,
                    })
                    return
                }

                // Session existante (disconnected ou pending_qr) → la réutiliser, jamais créer un doublon
                await updateTenantStatus(existingForUser.id, 'pending_qr')
                tenantManager.createSession(existingForUser.id).catch((err) => {
                    logger.error({ component: 'API', tenantId: existingForUser.id, err }, 'Erreur relancement session tenant')
                })
                logger.info({ component: 'API', tenantId: existingForUser.id, userUid }, 'Session existante relancée (reconnexion)')
                res.status(200).json({
                    success:  true,
                    tenantId: existingForUser.id,
                    status:   'pending_qr',
                    message:  'Session relancée. Scannez le QR code pour reconnecter.',
                })
                return
            }

            const tenant = await createTenant({
                name:       typeof name === 'string' ? name.trim() : undefined,
                webhookUrl: typeof webhookUrl === 'string' ? webhookUrl.trim() : undefined,
                userUid,
            })

            // Démarrer la session WhatsApp - async, le QR sera dispo dans quelques secondes
            tenantManager.createSession(tenant.id).catch((err) => {
                logger.error({ component: 'API', tenantId: tenant.id, err }, 'Erreur création session tenant')
            })

            logger.info({ component: 'API', tenantId: tenant.id, userUid }, 'Tenant créé (self-service) - téléphone en attente de scan')

            res.status(201).json({
                success:  true,
                tenantId: tenant.id,
                status:   'pending_qr',
                message:  'Session en cours de démarrage. Appelez GET /api/v1/tenants/me/qr dans 3-5 secondes.',
            })

        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : ''
            if (msg.includes('Duplicate') || msg.includes('uq_phone')) {
                res.status(409).json({ success: false, error: { code: 'TENANT_ALREADY_EXISTS', message: 'Un tenant avec ce numéro existe déjà' } })
                return
            }
            logger.error({ component: 'API', err }, 'Erreur création tenant')
            res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: config.isProd ? 'Erreur interne' : msg } })
        }
    })

    // ── GET /api/v1/tenants/me - MA session ────────────────────────────────────
    router.get('/tenants/me', requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)

        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session WhatsApp liée à ce compte' } })
            return
        }

        res.json({
            success:         true,
            tenantId:        tenant.id,
            phone:           maskPhone(tenant.phone),
            name:            tenant.name,
            status:          tenant.status,
            apiKeyHint:      tenant.apiKeyHint,
            apiKeyExpiresAt: tenant.apiKeyExpiresAt,
            connectedAt:     tenant.connectedAt,
            createdAt:       tenant.createdAt,
            usageType:       tenant.usageType,
            messagesLimit:   tenant.messagesLimit,
            messagesSent:    tenant.messagesSent,
            referralCode:    tenant.referralCode,
        })
    })

    // ── GET /api/v1/tenants/me/qr - MON QR code courant ────────────────────────
    router.get('/tenants/me/qr', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)

        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session WhatsApp liée à ce compte' } })
            return
        }

        if (tenant.status === 'connected') {
            res.status(200).json({ success: true, status: 'connected', message: 'Votre session est déjà connectée' })
            return
        }

        let rawQr = tenantManager.getLastQr(tenant.id)

        // Si pas de QR en mémoire et la session n'est pas active, la (re)lancer.
        // Cela couvre : redémarrage du serveur, session pending_qr non restaurée,
        // ou premier appel trop rapide après POST /tenants.
        if (!rawQr && !tenantManager.isConnected(tenant.id)) {
            tenantManager.createSession(tenant.id).catch((err) => {
                logger.error({ component: 'API', tenantId: tenant.id, err }, 'Erreur (re)lancement session tenant depuis /me/qr')
            })
            res.status(202).json({
                success: false,
                status:  'pending_qr',
                message: 'Session en cours de démarrage - le QR arrivera via Socket.io dans 2-5 secondes.',
            })
            return
        }

        if (!rawQr) {
            res.status(202).json({
                success: false,
                status:  'pending_qr',
                message: 'QR code pas encore disponible - réessayez dans 2-3 secondes',
            })
            return
        }

        try {
            const qrBase64 = await qrcode.toDataURL(rawQr)
            res.json({
                success:      true,
                status:       'pending_qr',
                tenantId:     tenant.id,
                qrCode:       qrBase64,
                expiresIn:    60,
                instructions: 'Scannez avec WhatsApp → Appareils liés → Lier un appareil.',
            })
        } catch (err) {
            logger.error({ component: 'API', err }, 'Erreur génération QR')
            res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Erreur génération QR' } })
        }
    })

    // ── POST /api/v1/tenants/me/activate - génère MA clé API (après QR scanné) ─
    // Appelée par le frontend juste après que l'utilisateur ait répondu au
    // prompt "possédez-vous un code de parrainage ?" (avec ou sans code).
    // Sans code → les privilèges du plan gratuit (price = 0) sont appliqués.
    router.post('/tenants/me/activate', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)

        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session WhatsApp liée à ce compte' } })
            return
        }

        if (tenant.status !== 'connected') {
            res.status(409).json({
                success: false,
                error: { code: 'SESSION_NOT_CONNECTED', message: 'Scannez d\'abord votre QR code avant d\'activer votre session' },
            })
            return
        }

        const { referralCode } = req.body as { referralCode?: unknown }
        const code = typeof referralCode === 'string' && referralCode.trim() ? referralCode.trim() : null

        try {
            const { token, hint, expiresAt } = await tenantManager.activateTenant(tenant.id, code)
            res.json({
                success:         true,
                tenantId:        tenant.id,
                apiKey:          token,
                apiKeyHint:      hint,
                apiKeyExpiresAt: expiresAt ? expiresAt.toISOString() : null,
            })
        } catch (err: unknown) {
            const e = err as { code?: string; message?: string }

            if (e.code === 'INVALID_REFERRAL_CODE') {
                res.status(400).json({ success: false, error: { code: 'INVALID_REFERRAL_CODE', message: 'Code de parrainage invalide ou introuvable' } })
                return
            }
            if (e.code === 'ALREADY_ACTIVATED') {
                res.status(409).json({ success: false, error: { code: 'ALREADY_ACTIVATED', message: 'Cette session possède déjà une clé API' } })
                return
            }
            logger.error({ component: 'API', err }, 'Erreur activation tenant (code de parrainage)')
            res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Erreur lors de l\'activation de la session' } })
        }
    })

    // ── PATCH /api/v1/tenants/me - mettre à jour MA config (webhook, nom) ──────
    router.patch('/tenants/me', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)

        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session WhatsApp liée à ce compte' } })
            return
        }

        const { webhookUrl, name } = req.body as {
            webhookUrl?: unknown
            name?: unknown
        }

        try {
            const { updateTenantWebhook, updateTenantName } = await import('../../db/TenantStore.js')

            if (webhookUrl !== undefined) {
                if (webhookUrl !== null && typeof webhookUrl !== 'string') {
                    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "'webhookUrl' doit être une chaîne de caractères ou null" } })
                    return
                }
                const url = typeof webhookUrl === 'string' ? webhookUrl.trim() : null

                // Validation basique URL
                if (url) {
                    try {
                        const parsed = new URL(url)
                        if (!['http:', 'https:'].includes(parsed.protocol)) {
                            res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "L'URL du webhook doit commencer par http:// ou https://" } })
                            return
                        }
                    } catch {
                        res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'URL de webhook invalide' } })
                        return
                    }
                }

                await updateTenantWebhook(tenant.id, url)
                logger.info({ component: 'API', tenantId: tenant.id, webhookUrl: url ? '***' : null }, 'Webhook tenant mis à jour')
            }

            if (name !== undefined) {
                if (name !== null && typeof name !== 'string') {
                    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "'name' doit être une chaîne de caractères ou null" } })
                    return
                }
                const trimmedName = typeof name === 'string' ? name.trim() : null
                await updateTenantName(tenant.id, trimmedName)
                logger.info({ component: 'API', tenantId: tenant.id }, 'Nom tenant mis à jour')
            }

            res.json({
                success: true,
                message: 'Configuration mise à jour',
                updated: {
                    ...(webhookUrl !== undefined ? { webhookConfigured: !!webhookUrl } : {}),
                    ...(name !== undefined ? { name: typeof name === 'string' ? name.trim() : null } : {}),
                },
            })
        } catch (err) {
            logger.error({ component: 'API', err }, 'Erreur mise à jour config tenant')
            res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Erreur lors de la mise à jour' } })
        }
    })

    // ── GET /api/v1/tenants/me/api-key - MA clé API complète ───────────────────
    router.get('/tenants/me/api-key', requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)

        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session WhatsApp liée à ce compte' } })
            return
        }

        const apiKey = await getTenantApiKey(tenant.id)
        if (!apiKey) {
            res.status(404).json({
                success: false,
                error: { code: 'API_KEY_NOT_FOUND', message: 'Aucune clé API - scannez d\'abord votre QR code' },
            })
            return
        }

        res.json({
            success:         true,
            tenantId:        tenant.id,
            apiKey,
            apiKeyHint:      tenant.apiKeyHint,
            apiKeyExpiresAt: tenant.apiKeyExpiresAt,
        })
    })

    // ── DELETE /api/v1/tenants/me - déconnecter MA session ──────────────────────
    router.delete('/tenants/me', requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)

        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session WhatsApp liée à ce compte' } })
            return
        }

        try {
            await tenantManager.closeSession(tenant.id)
            await deleteTenant(tenant.id)
            logger.warn({ component: 'API', tenantId: tenant.id, userUid: req.firebaseUser!.uid }, 'Session tenant supprimée (self-service)')
            res.json({ success: true, message: 'Session supprimée' })
        } catch (err) {
            logger.error({ component: 'API', err }, 'Erreur suppression tenant (self-service)')
            res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Erreur lors de la suppression' } })
        }
    })

    // ── GET /api/v1/tenants/me/logs - historique des messages envoyés ──────────
    router.get('/tenants/me/logs', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)
        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session liée à ce compte' } })
            return
        }
        const limit = Math.min(parseInt(req.query['limit'] as string) || 50, 200)
        const logs  = await listLoggedMessagesForTenant(tenant.id, limit)
        res.json({
            success: true,
            tenantId: tenant.id,
            count: logs.length,
            logs: logs.map(m => ({
                id:           m.id,
                to:           maskPhone(m.toJid),
                toType:       m.toType,
                message:      m.message ? m.message.substring(0, 100) + (m.message.length > 100 ? '…' : '') : null,
                hasMedia:     m.hasMedia,
                mediaType:    m.mediaType,
                status:       m.status,
                errorCode:    m.errorCode,
                errorMessage: m.errorMessage,
                waMessageId:  m.waMessageId,
                createdAt:    m.createdAt,
                sentAt:       m.sentAt,
            })),
        })
    })

    // ── POST /api/v1/tenants/me/webhook/test - tester l'URL du webhook ─────────
    router.post('/tenants/me/webhook/test', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)
        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session liée à ce compte' } })
            return
        }
        if (!tenant.webhookUrl) {
            res.status(400).json({ success: false, error: { code: 'NO_WEBHOOK_URL', message: 'Aucune URL de webhook configurée' } })
            return
        }
        const payload = {
            event:     'webhook.test',
            tenantId:  tenant.id,
            message:   'Ceci est un message de test envoyé par Convessa pour vérifier votre webhook.',
            timestamp: new Date().toISOString(),
        }
        try {
            const controller = new AbortController()
            const timeout    = setTimeout(() => controller.abort(), 8000)
            const response   = await fetch(tenant.webhookUrl, {
                method:  'POST',
                headers: { 'Content-Type': 'application/json', 'X-Convessa-Event': 'webhook.test' },
                body:    JSON.stringify(payload),
                signal:  controller.signal,
            })
            clearTimeout(timeout)
            res.json({
                success:    true,
                statusCode: response.status,
                ok:         response.ok,
                message:    response.ok ? 'Webhook joignable - réponse reçue' : `Le webhook a répondu avec HTTP ${response.status}`,
            })
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Erreur inconnue'
            const isTimeout = msg.includes('abort') || msg.includes('timeout')
            res.status(200).json({
                success:  false,
                ok:       false,
                message:  isTimeout ? 'Timeout - le webhook n\'a pas répondu en 8 secondes' : `Impossible de joindre le webhook : ${msg}`,
            })
        }
    })

    // ── GET /api/v1/tenants/me/webhook/logs - historique des appels webhook ─────
    router.get('/tenants/me/webhook/logs', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)
        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session liée à ce compte' } })
            return
        }
        const limit = Math.min(parseInt(req.query['limit'] as string) || 50, 200)
        const logs  = await listWebhookLogsForTenant(tenant.id, limit)
        res.json({
            success:    true,
            tenantId:   tenant.id,
            webhookUrl: tenant.webhookUrl,
            count:      logs.length,
            logs:       logs.map(l => ({
                id:           l.id,
                event:        l.event,
                url:          l.url,
                statusCode:   l.statusCode,
                status:       l.status,
                durationMs:   l.durationMs,
                errorMessage: l.errorMessage,
                createdAt:    l.createdAt,
            })),
        })
    })

    // ── GET /api/v1/tenants/me/webhooks - lister mes webhooks ──────────────────
    router.get('/tenants/me/webhooks', requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)
        if (!tenant) { res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session' } }); return }
        const webhooks = await listTenantWebhooks(tenant.id)
        res.json({ success: true, webhooks, availableEvents: ALL_EVENTS })
    })

    // ── POST /api/v1/tenants/me/webhooks - créer un webhook ────────────────────
    router.post('/tenants/me/webhooks', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)
        if (!tenant) { res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session' } }); return }

        const { name, url, events, active } = req.body as { name?: unknown; url?: unknown; events?: unknown; active?: unknown }

        if (!name || typeof name !== 'string' || !name.trim()) {
            res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "'name' est requis" } }); return
        }
        if (!url || typeof url !== 'string' || !url.trim()) {
            res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "'url' est requis" } }); return
        }
        try { const u = new URL(url as string); if (!['http:', 'https:'].includes(u.protocol)) throw new Error() }
        catch { res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "URL invalide" } }); return }

        // Valider les événements
        let parsedEvents: WebhookEvent[] | null = null
        if (events !== undefined && events !== null) {
            if (!Array.isArray(events) || events.some(e => !ALL_EVENTS.includes(e as WebhookEvent))) {
                res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: `Événements invalides. Valeurs acceptées : ${ALL_EVENTS.join(', ')}` } }); return
            }
            parsedEvents = events.length > 0 ? events as WebhookEvent[] : null
        }

        // Limite : 10 webhooks max par tenant
        const existing = await listTenantWebhooks(tenant.id)
        if (existing.length >= 10) {
            res.status(429).json({ success: false, error: { code: 'WEBHOOK_LIMIT_REACHED', message: 'Maximum 10 webhooks par compte' } }); return
        }

        const webhook = await createTenantWebhook({
            tenantId: tenant.id,
            name:     (name as string).trim(),
            url:      (url as string).trim(),
            events:   parsedEvents,
            active:   active !== false,
        })
        res.status(201).json({ success: true, webhook })
    })

    // ── PATCH /api/v1/tenants/me/webhooks/:webhookId - modifier un webhook ──────
    router.patch('/tenants/me/webhooks/:webhookId', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)
        if (!tenant) { res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session' } }); return }

        const { webhookId } = req.params as { webhookId: string }
        const existing = await getTenantWebhookById(webhookId)
        if (!existing || existing.tenantId !== tenant.id) {
            res.status(404).json({ success: false, error: { code: 'WEBHOOK_NOT_FOUND', message: 'Webhook introuvable' } }); return
        }

        const { name, url, events, active } = req.body as Record<string, unknown>
        const update: { name?: string; url?: string; events?: WebhookEvent[] | null; active?: boolean } = {}

        if (name !== undefined) {
            if (typeof name !== 'string' || !name.trim()) { res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "'name' invalide" } }); return }
            update.name = (name as string).trim()
        }
        if (url !== undefined) {
            if (typeof url !== 'string') { res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "'url' invalide" } }); return }
            try { const u = new URL(url); if (!['http:', 'https:'].includes(u.protocol)) throw new Error() }
            catch { res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: "URL invalide" } }); return }
            update.url = url.trim()
        }
        if (events !== undefined) {
            if (events === null || (Array.isArray(events) && events.length === 0)) {
                update.events = null
            } else if (Array.isArray(events) && events.every(e => ALL_EVENTS.includes(e as WebhookEvent))) {
                update.events = events as WebhookEvent[]
            } else {
                res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Événements invalides' } }); return
            }
        }
        if (active !== undefined) update.active = Boolean(active)

        await updateTenantWebhookEntry(webhookId, tenant.id, update)
        const updated = await getTenantWebhookById(webhookId)
        res.json({ success: true, webhook: updated })
    })

    // ── DELETE /api/v1/tenants/me/webhooks/:webhookId - supprimer un webhook ───
    router.delete('/tenants/me/webhooks/:webhookId', requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)
        if (!tenant) { res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session' } }); return }

        const { webhookId } = req.params as { webhookId: string }
        const existing = await getTenantWebhookById(webhookId)
        if (!existing || existing.tenantId !== tenant.id) {
            res.status(404).json({ success: false, error: { code: 'WEBHOOK_NOT_FOUND', message: 'Webhook introuvable' } }); return
        }
        await deleteTenantWebhook(webhookId, tenant.id)
        res.json({ success: true, message: 'Webhook supprimé' })
    })

    // ── POST /api/v1/tenants/me/webhooks/:webhookId/test - tester un webhook ───
    router.post('/tenants/me/webhooks/:webhookId/test', rateLimit, requireFirebaseAuth, async (req, res) => {
        const tenant = await getTenantByUserUid(req.firebaseUser!.uid)
        if (!tenant) { res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Aucune session' } }); return }

        const { webhookId } = req.params as { webhookId: string }
        const wh = await getTenantWebhookById(webhookId)
        if (!wh || wh.tenantId !== tenant.id) {
            res.status(404).json({ success: false, error: { code: 'WEBHOOK_NOT_FOUND', message: 'Webhook introuvable' } }); return
        }

        const result = await testWebhookUrl(tenant.id, wh.url)
        res.json({ success: true, ...result })
    })

    // ═══════════════════════════════════════════════════════════════════════
    // BACKOFFICE ADMIN - clé Bridge (X-Api-Key), jamais utilisé par le frontend tenant
    // ═══════════════════════════════════════════════════════════════════════

    // ── GET /api/v1/tenants/:id ───────────────────────────────────────────────
    router.get('/tenants/:id', requireApiKey, async (req, res) => {
        const tenant = await getTenantById(req.params['id'] as string)

        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Tenant introuvable' } })
            return
        }

        res.json({
            success:     true,
            tenantId:    tenant.id,
            userUid:     tenant.userUid,
            phone:       maskPhone(tenant.phone),
            name:        tenant.name,
            status:      tenant.status,
            apiKeyHint:  tenant.apiKeyHint,
            connectedAt: tenant.connectedAt,
            createdAt:   tenant.createdAt,
        })
    })

    // ── DELETE /api/v1/tenants/:id ────────────────────────────────────────────
    router.delete('/tenants/:id', requireApiKey, async (req, res) => {
        const id = req.params['id'] as string

        const tenant = await getTenantById(id)
        if (!tenant) {
            res.status(404).json({ success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Tenant introuvable' } })
            return
        }

        try {
            await tenantManager.closeSession(id)
            await deleteTenant(id)
            res.json({ success: true, message: 'Tenant supprimé' })
        } catch (err) {
            logger.error({ component: 'API', err }, 'Erreur suppression tenant')
            res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Erreur lors de la suppression' } })
        }
    })

    // ── GET /api/v1/tenants - liste complète (admin uniquement) ─────────────────
    router.get('/tenants', requireApiKey, async (_req, res) => {
        const tenants = await listTenants()
        res.json({
            success: true,
            count:   tenants.length,
            tenants: tenants.map(t => ({
                tenantId:        t.id,
                userUid:         t.userUid,
                phone:           maskPhone(t.phone),
                name:            t.name,
                status:          t.status,
                apiKeyHint:      t.apiKeyHint,
                apiKeyExpiresAt: t.apiKeyExpiresAt,
                connectedAt:     t.connectedAt,
                createdAt:       t.createdAt,
            })),
        })
    })

    return router
}