

import makeWASocket, {
    DisconnectReason,
    fetchLatestBaileysVersion,
    DEFAULT_CONNECTION_CONFIG,
    type WASocket,
} from '@whiskeysockets/baileys'
import { Boom }          from '@hapi/boom'
import { EventEmitter }  from 'events'

import { config }                                              from '../config.js'
import { logger, maskPhone }                                   from '../services/logger.js'
import { sendDisconnectAlert }                                 from '../services/mailer.js'
import {
    useDbAuthState,
    updateSessionStatus,
    deleteSession,
    type SessionStatus,
} from '../db/SessionStore.js'

const SESSION_ID = 'primary'

// Logger Baileys - objet simple avec les 6 niveaux attendus par Baileys v7
// On ne logue rien (silent) mais on respecte l'interface exacte attendue (ILogger)
const baileysLogger = {
    level: 'silent' as const,
    trace: () => {},
    debug: () => {},
    info:  () => {},
    warn:  () => {},
    error: () => {},
    fatal: () => {},
    child: () => baileysLogger,
}

// Délais de reconnexion : 1s, 2s, 4s, 8s, 16s, 30s max
const RECONNECT_DELAYS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000] as const

export type ConnectionStatus =
    | { status: 'connected';    phone: string; name: string; connectedAt: string }
    | { status: 'disconnected'; reason?: string }
    | { status: 'awaiting_qr' }

export class WhatsAppManager extends EventEmitter {

    private sock:              WASocket | null = null
    private isConnected:       boolean         = false
    private isAwaitingQr:      boolean         = false
    private isInitializing:    boolean         = false
    private reconnectAttempt:  number          = 0
    private connectedAt:       string | null   = null
    private connectedPhone:    string | null   = null
    private connectedName:     string | null   = null
    private alertSentForEvent: boolean         = false
    private lastQr:            string | null   = null  // QR courant mis en cache

    constructor() {
        super()
        this.setMaxListeners(50)
    }

    // ── Initialisation ─────────────────────────────────────────────────────────

    async init(): Promise<void> {
        if (this.isInitializing) {
            logger.debug({ component: 'WhatsAppManager' }, 'Init déjà en cours - ignoré')
            return
        }

        this.isInitializing   = true
        this.alertSentForEvent = false

        try {
            if (this.sock) {
                this._closeSocket(this.sock)
                this.sock = null
            }

            const { state, saveCreds } = await useDbAuthState(SESSION_ID)
            const { version }          = await fetchLatestBaileysVersion()

            logger.info({ component: 'WhatsAppManager', version: version.join('.'), registered: state.creds.registered }, 'Démarrage Baileys')

            this.sock = makeWASocket({
                version,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                logger: baileysLogger as any,
                auth:   state,
                syncFullHistory: false,
                printQRInTerminal: false,
                browser: ['Convessa Gateway', 'Chrome', '120.0.0'],
                defaultQueryTimeoutMs: undefined,
                connectTimeoutMs: 60_000,
                qrTimeout: 60_000,
                markOnlineOnConnect: true,
            })

            logger.info({ component: 'WhatsAppManager' }, 'Socket créé - attente connexion...')

            // ── Événements de connexion ──────────────────────────────────────
            this.sock.ev.on('connection.update', async (update) => {
                const { connection, lastDisconnect, qr } = update

                // Log pour debugging
                logger.info({ component: 'WhatsAppManager', update: JSON.stringify({ connection, qr: qr ? 'present' : 'absent' }) }, 'connection.update event')

                if (qr) {
                    this.isConnected  = false
                    this.isAwaitingQr = true
                    this.lastQr       = qr          // mise en cache
                    this.emit('qr', qr)
                    await updateSessionStatus(SESSION_ID, 'disconnected')
                }

                if (connection === 'close') {
                    this.isConnected     = false
                    this.isAwaitingQr    = false
                    this.lastQr          = null     // QR invalide après déconnexion
                    this.connectedPhone  = null
                    this.connectedName   = null
                    this.connectedAt     = null

                    const statusCode      = (lastDisconnect?.error as Boom)?.output?.statusCode
                    const isLoggedOut     = statusCode === DisconnectReason.loggedOut
                    const shouldReconnect = !isLoggedOut

                    logger.warn(
                        { component: 'WhatsAppManager', statusCode, shouldReconnect },
                        `Connexion fermée - code: ${statusCode ?? 'inconnu'}`
                    )

                    if (isLoggedOut) {
                        // Déconnexion définitive - session révoquée par WhatsApp
                        await updateSessionStatus(SESSION_ID, 'revoked')
                        this.emit('logged_out', { reason: 'session_revoked' })

                        // Alerte e-mail une seule fois par événement
                        if (!this.alertSentForEvent && config.alert) {
                            this.alertSentForEvent = true
                            await sendDisconnectAlert(config.alert, {
                                phone:      maskPhone(this.connectedPhone ?? 'inconnu'),
                                reason:     'Session révoquée par WhatsApp (loggedOut)',
                                occurredAt: new Date().toISOString(),
                            })
                        }

                        setTimeout(() => this.init(), 500)

                    } else {
                        // Déconnexion temporaire - tentative de reconnexion
                        await updateSessionStatus(SESSION_ID, 'disconnected')
                        this.emit('status_update', { status: 'disconnected', reason: 'network' })

                        const delay = RECONNECT_DELAYS[
                            Math.min(this.reconnectAttempt, RECONNECT_DELAYS.length - 1)
                        ] ?? 30_000
                        this.reconnectAttempt++

                        logger.info(
                            { component: 'WhatsAppManager', attempt: this.reconnectAttempt, delayMs: delay },
                            `Reconnexion dans ${delay / 1000}s...`
                        )

                        setTimeout(() => this.init(), delay)
                    }

                } else if (connection === 'open') {
                    this.isConnected      = true
                    this.isAwaitingQr     = false
                    this.lastQr           = null     // plus besoin du QR
                    this.reconnectAttempt = 0
                    this.connectedAt      = new Date().toISOString()
                    this.connectedPhone   = this.sock?.user?.id   ?? null
                    this.connectedName    = this.sock?.user?.name ?? null

                    await updateSessionStatus(SESSION_ID, 'active', {
                        phone:       this.connectedPhone ?? undefined,
                        displayName: this.connectedName  ?? undefined,
                    })

                    logger.info(
                        {
                            component: 'WhatsAppManager',
                            phone:     maskPhone(this.connectedPhone ?? ''),
                            name:      this.connectedName,
                        },
                        'WhatsApp connecté'
                    )

                    this.emit('ready', this.getStatus())
                    this.emit('status_update', this.getStatus())
                }
            })

            this.sock.ev.on('creds.update', saveCreds)

            this.sock.ev.on('messages.upsert', (m) => {
                if (m.type === 'notify') {
                    this.emit('message', m)
                }
            })

        } catch (err) {
            logger.error({ component: 'WhatsAppManager', err }, 'Erreur initialisation')

            const delay = RECONNECT_DELAYS[
                Math.min(this.reconnectAttempt, RECONNECT_DELAYS.length - 1)
            ] ?? 30_000
            this.reconnectAttempt++

            setTimeout(() => this.init(), delay)

        } finally {
            this.isInitializing = false
        }
    }

    // ── Déconnexion ────────────────────────────────────────────────────────────

    async logout(): Promise<void> {
        this.isConnected    = false
        this.connectedPhone = null
        this.connectedName  = null
        this.connectedAt    = null

        if (this.sock) {
            try { await this.sock.logout() } catch { /* déjà invalide */ }
            this._closeSocket(this.sock)
            this.sock = null
        }

        await deleteSession(SESSION_ID)
        this.emit('logged_out', { reason: 'logged_out' })

        setTimeout(() => this.init(), 500)
    }

    // ── Envoi de message ───────────────────────────────────────────────────────

    async sendMessage(
        remoteJid: string,
        text: string | null,
        media?: import('../db/MessageQueue.js').MediaPayload,
        buttons?: import('../db/MessageQueue.js').ButtonsPayload,
        timeoutMs = 15_000
    ): Promise<void> {
        if (!this.sock)        throw new Error('Socket non initialisé')
        if (!this.isConnected) throw new Error('WhatsApp non connecté')

        let sendPromise: Promise<unknown>

        if (buttons) {
            sendPromise = this._sendButtons(remoteJid, buttons)
        } else if (media) {
            sendPromise = this._sendMedia(remoteJid, text, media)
        } else if (text) {
            sendPromise = this.sock.sendMessage(remoteJid, { text })
        } else {
            throw new Error('Le message doit contenir du texte, un média ou des boutons')
        }

        const timeout = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Timeout après ${timeoutMs}ms`)), timeoutMs)
        )

        await Promise.race([sendPromise, timeout])
    }

    private async _sendMedia(
        remoteJid: string,
        caption:   string | null,
        media:     import('../db/MessageQueue.js').MediaPayload
    ): Promise<unknown> {
        if (!this.sock) throw new Error('Socket non initialisé')

        // Résoudre la source : URL ou base64
        let mediaData: Buffer | { url: string }
        if (media.url) {
            mediaData = { url: media.url }
        } else if (media.base64) {
            mediaData = Buffer.from(media.base64, 'base64')
        } else {
            throw new Error('Média sans source (ni url ni base64)')
        }

        const commonOpts = caption ? { caption } : {}

        switch (media.type) {
            case 'image':
                return this.sock.sendMessage(remoteJid, {
                    image:    mediaData,
                    mimetype: media.mime,
                    ...commonOpts,
                })

            case 'video':
                return this.sock.sendMessage(remoteJid, {
                    video:    mediaData,
                    mimetype: media.mime,
                    ...commonOpts,
                })

            case 'audio':
                return this.sock.sendMessage(remoteJid, {
                    audio:    mediaData,
                    mimetype: media.mime,
                    ptt:      false,  // false = fichier audio, true = note vocale
                })

            case 'document':
                return this.sock.sendMessage(remoteJid, {
                    document:  mediaData,
                    mimetype:  media.mime,
                    fileName:  media.name ?? 'fichier',
                    ...commonOpts,
                })

            default:
                throw new Error(`Type de média non supporté : ${media.type}`)
        }
    }

    private async _sendButtons(
        remoteJid: string,
        buttons:   import('../db/MessageQueue.js').ButtonsPayload
    ): Promise<unknown> {
        if (!this.sock) throw new Error('Socket non initialisé')
        if (!buttons.buttons || buttons.buttons.length === 0) {
            throw new Error('Le message avec boutons doit contenir au moins 1 bouton')
        }

        try {
            const { proto, generateWAMessageFromContent, isJidGroup } = await import('@whiskeysockets/baileys')

            const nativeFlowButtons = buttons.buttons.map(btn => {
                if (btn.copyCode) {
                    return proto.Message.InteractiveMessage.NativeFlowMessage.NativeFlowButton.create({
                        name: 'cta_copy',
                        buttonParamsJson: JSON.stringify({ display_text: btn.text, copy_code: btn.copyCode }),
                    })
                }
                return proto.Message.InteractiveMessage.NativeFlowMessage.NativeFlowButton.create({
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({ display_text: btn.text, id: btn.id }),
                })
            })

            const interactiveMessage = proto.Message.InteractiveMessage.create({
                body:   proto.Message.InteractiveMessage.Body.create({ text: buttons.body }),
                footer: proto.Message.InteractiveMessage.Footer.create({ text: buttons.footer ?? '' }),
                nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                    buttons: nativeFlowButtons, messageParamsJson: '{}', messageVersion: 1,
                }),
            })

            const waMessage = generateWAMessageFromContent(remoteJid, { interactiveMessage }, { userJid: this.sock.user?.id ?? '' })

            const PRIVACY_MODE_TS_OFFSET = 77980457
            const privacyModeTs = (Math.floor(Date.now() / 1000) - PRIVACY_MODE_TS_OFFSET).toString()
            const bizNode = {
                tag: 'biz', attrs: { actual_actors: '2', host_storage: '2', privacy_mode_ts: privacyModeTs },
                content: [
                    { tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] },
                    { tag: 'quality_control', attrs: { source_type: 'third_party' } },
                ],
            }
            const botNode = { tag: 'bot', attrs: { biz_bot: '1' }, content: undefined }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const additionalNodes: any[] = isJidGroup(remoteJid) ? [bizNode] : [botNode, bizNode]

            await this.sock.relayMessage(remoteJid, waMessage.message!, { messageId: waMessage.key.id!, additionalNodes })
            return waMessage

        } catch {
            const pollName = buttons.footer ? `${buttons.body}\n${buttons.footer}` : buttons.body
            return this.sock.sendMessage(remoteJid, {
                poll: { name: pollName, values: buttons.buttons.map(btn => btn.text), selectableCount: 1 },
            })
        }
    }

    // ── Groupes (compte admin) ────────────────────────────────────────────────
    // Utilisé pour le groupe WhatsApp dédié aux notifications "Messages depuis
    // Contact" : création, gestion des participants, renommage - depuis le
    // backoffice, sans configuration manuelle préalable.

    /**
     * Crée un groupe WhatsApp depuis le compte admin.
     * Comme pour les tenants, les participants dont les réglages de
     * confidentialité empêchent l'ajout direct reçoivent le lien d'invitation
     * en message privé plutôt que d'échouer silencieusement.
     */
    async createGroup(
        name: string,
        participantsJid: string[]
    ): Promise<{ groupJid: string; addedJids: string[]; invitedByLinkJids: string[] }> {
        if (!this.sock)        throw new Error('Socket non initialisé')
        if (!this.isConnected) throw new Error('WhatsApp non connecté')

        const group    = await this.sock.groupCreate(name, participantsJid)
        const groupJid = group.id

        const presentJids = new Set((group.participants ?? []).map(p => p.id))
        const addedJids:  string[] = participantsJid.filter(jid => presentJids.has(jid))
        const failedJids: string[] = participantsJid.filter(jid => !presentJids.has(jid))

        const invitedByLinkJids: string[] = []
        if (failedJids.length > 0) {
            try {
                const code = await this.sock.groupInviteCode(groupJid)
                if (!code) throw new Error('Code d\'invitation introuvable')
                const link = `https://chat.whatsapp.com/${code}`
                for (const jid of failedJids) {
                    try {
                        await this.sock.sendMessage(jid, { text: `Vous avez été invité(e) au groupe "${name}". Rejoignez via ce lien : ${link}` })
                        invitedByLinkJids.push(jid)
                    } catch (err) {
                        logger.warn({ component: 'WhatsAppManager', jid, err }, 'Impossible d\'envoyer le lien d\'invitation par DM')
                    }
                }
            } catch (err) {
                logger.warn({ component: 'WhatsAppManager', err }, 'Impossible de générer le lien d\'invitation pour le fallback')
            }
        }

        logger.info(
            { component: 'WhatsAppManager', groupJid, added: addedJids.length, invitedByLink: invitedByLinkJids.length },
            'Groupe WhatsApp admin créé'
        )

        return { groupJid, addedJids, invitedByLinkJids }
    }

    /** Métadonnées d'un groupe (nom, participants, etc.). */
    async getGroupMetadata(groupJid: string) {
        if (!this.sock)        throw new Error('Socket non initialisé')
        if (!this.isConnected) throw new Error('WhatsApp non connecté')
        return this.sock.groupMetadata(groupJid)
    }

    /** Ajoute des participants à un groupe existant (avec fallback lien d'invitation). */
    async addGroupParticipants(
        groupJid: string,
        participantsJid: string[]
    ): Promise<{ addedJids: string[]; invitedByLinkJids: string[] }> {
        if (!this.sock)        throw new Error('Socket non initialisé')
        if (!this.isConnected) throw new Error('WhatsApp non connecté')

        const results = await this.sock.groupParticipantsUpdate(groupJid, participantsJid, 'add')

        const addedJids: string[]  = []
        const failedJids: string[] = []
        for (const r of results) {
            if (!r.jid) continue
            if (r.status === '200') addedJids.push(r.jid)
            else failedJids.push(r.jid)
        }

        const invitedByLinkJids: string[] = []
        if (failedJids.length > 0) {
            try {
                const code = await this.sock.groupInviteCode(groupJid)
                if (!code) throw new Error('Code d\'invitation introuvable')
                const link = `https://chat.whatsapp.com/${code}`
                for (const jid of failedJids) {
                    try {
                        await this.sock.sendMessage(jid, { text: `Voici le lien pour rejoindre le groupe : ${link}` })
                        invitedByLinkJids.push(jid)
                    } catch { /* ignoré */ }
                }
            } catch { /* ignoré */ }
        }

        return { addedJids, invitedByLinkJids }
    }

    /** Retire des participants d'un groupe existant. */
    async removeGroupParticipants(groupJid: string, participantsJid: string[]): Promise<void> {
        if (!this.sock)        throw new Error('Socket non initialisé')
        if (!this.isConnected) throw new Error('WhatsApp non connecté')
        await this.sock.groupParticipantsUpdate(groupJid, participantsJid, 'remove')
    }

    /** Renomme un groupe existant. */
    async updateGroupSubject(groupJid: string, name: string): Promise<void> {
        if (!this.sock)        throw new Error('Socket non initialisé')
        if (!this.isConnected) throw new Error('WhatsApp non connecté')
        await this.sock.groupUpdateSubject(groupJid, name)
    }

    /** Récupère (ou génère) le code d'invitation d'un groupe. */
    async getGroupInviteCode(groupJid: string): Promise<string> {
        if (!this.sock)        throw new Error('Socket non initialisé')
        if (!this.isConnected) throw new Error('WhatsApp non connecté')
        const code = await this.sock.groupInviteCode(groupJid)
        if (!code) throw new Error('Code d\'invitation introuvable')
        return code
    }

    // ── Statut ─────────────────────────────────────────────────────────────────

    getStatus(): ConnectionStatus {
        if (this.isConnected && this.connectedPhone) {
            return {
                status:      'connected',
                phone:       maskPhone(this.connectedPhone),
                name:        this.connectedName ?? '',
                connectedAt: this.connectedAt ?? new Date().toISOString(),
            }
        }
        if (this.isAwaitingQr) {
            return { status: 'awaiting_qr' }
        }
        return { status: 'disconnected' }
    }

    isReady(): boolean {
        return this.isConnected && this.sock !== null
    }

    /**
     * Retourne le JID normalisé du compte admin connecté (ex: "22912345678@s.whatsapp.net"),
     * ou null si non connecté. Le device ID Baileys (":19") est retiré pour obtenir
     * un JID utilisable comme destinataire d'un message.
     */
    getConnectedJid(): string | null {
        if (!this.isConnected || !this.connectedPhone) return null
        // Format Baileys : "22912345678:19@s.whatsapp.net" - on retire le device ID
        const rawNumber = this.connectedPhone.split('@')[0]?.split(':')[0] ?? ''
        if (!rawNumber) return null
        return `${rawNumber}@s.whatsapp.net`
    }

    getSocket(): WASocket | null {
        return this.sock
    }

    getLastQr(): string | null {
        return this.lastQr
    }

    // ── Utilitaires privés ─────────────────────────────────────────────────────

    private _closeSocket(sock: WASocket): void {
        const events = [
            'connection.update', 'creds.update', 'messaging-history.set',
            'chats.upsert', 'chats.update', 'chats.delete', 'presence.update',
            'contacts.upsert', 'contacts.update', 'messages.delete',
            'messages.update', 'messages.media-update', 'messages.upsert',
            'messages.reaction', 'message-receipt.update', 'groups.upsert',
            'groups.update', 'group-participants.update', 'blocklist.set',
            'blocklist.update', 'call', 'labels.edit', 'labels.association',
            'settings.update',
        ] as const

        for (const event of events) {
            try { sock.ev.removeAllListeners(event) } catch { /* ignoré */ }
        }
        try { sock.end(undefined) } catch { /* déjà fermé */ }
    }
}
