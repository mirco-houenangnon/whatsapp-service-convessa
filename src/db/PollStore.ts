/**
 * PollStore.ts - Persistance des sondages WhatsApp envoyés.
 *
 * Quand un tenant envoie un message avec `buttons`, on utilise l'API `poll`
 * de Baileys (sondage à choix unique). Pour pouvoir déchiffrer les votes
 * ultérieurs (même après redémarrage du serveur), on persiste ici :
 *   - le waMessageId WhatsApp du sondage
 *   - la messageSecret (clé de chiffrement AES-256-GCM)
 *   - le JID créateur (tenant)
 *   - les options { id, text } pour retrouver le buttonId à partir du texte voté
 *
 * TTL : 7 jours. Un vote après ce délai est ignoré (très rare en pratique).
 */

import { query, execute } from './connection.js'

export interface PollEntry {
    waMessageId:   string
    tenantId:      string
    creatorJid:    string
    messageSecret: Buffer
    buttons:       Array<{ id: string; text: string }>
    createdAt:     Date
}

// ── Écriture ──────────────────────────────────────────────────────────────────

export async function savePoll(entry: Omit<PollEntry, 'createdAt'>): Promise<void> {
    await execute(
        `INSERT INTO wa_poll_cache
            (wa_message_id, tenant_id, creator_jid, message_secret, buttons)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
            creator_jid    = VALUES(creator_jid),
            message_secret = VALUES(message_secret),
            buttons        = VALUES(buttons)`,
        [
            entry.waMessageId,
            entry.tenantId,
            entry.creatorJid,
            entry.messageSecret.toString('hex'),           // Buffer → hex string
            JSON.stringify(entry.buttons),
        ]
    )
}

// ── Lecture ───────────────────────────────────────────────────────────────────

export async function getPoll(waMessageId: string): Promise<PollEntry | null> {
    const rows = await query<{
        wa_message_id:   string
        tenant_id:       string
        creator_jid:     string
        message_secret:  string
        buttons:         string
        created_at:      Date
    }>(
        `SELECT * FROM wa_poll_cache WHERE wa_message_id = ? LIMIT 1`,
        [waMessageId]
    )

    const row = rows[0]
    if (!row) return null

    return {
        waMessageId:   row.wa_message_id,
        tenantId:      row.tenant_id,
        creatorJid:    row.creator_jid,
        messageSecret: Buffer.from(row.message_secret, 'hex'),
        buttons:       JSON.parse(row.buttons) as Array<{ id: string; text: string }>,
        createdAt:     row.created_at,
    }
}

// ── Nettoyage ─────────────────────────────────────────────────────────────────

/** Supprime les entrées de plus de 7 jours. Appelé au démarrage du serveur. */
export async function cleanExpiredPolls(): Promise<void> {
    await execute(
        `DELETE FROM wa_poll_cache WHERE created_at < DATE_SUB(NOW(), INTERVAL 7 DAY)`
    ).catch(() => { /* non bloquant */ })
}
