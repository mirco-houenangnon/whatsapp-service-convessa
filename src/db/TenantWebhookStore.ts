/**
 * TenantWebhookStore.ts - CRUD multi-webhooks par tenant - MySQL.
 *
 * Chaque tenant peut avoir plusieurs webhooks avec :
 *   - un nom lisible
 *   - une URL cible
 *   - une liste d'événements filtrés (null = tous)
 *   - un flag actif/inactif
 */

import { v4 as uuidv4 } from 'uuid'
import { query, execute } from './connection.js'
import { logger }         from '../services/logger.js'

export const ALL_EVENTS = [
    'message.sent',
    'message.failed',
    'button.clicked',
    'tenant.connected',
    'webhook.test',
] as const

export type WebhookEvent = typeof ALL_EVENTS[number]

export interface TenantWebhook {
    id:        string
    tenantId:  string
    name:      string
    url:       string
    events:    WebhookEvent[] | null   // null = tous les événements
    active:    boolean
    createdAt: Date
    updatedAt: Date
}

interface TenantWebhookRow {
    id:         string
    tenant_id:  string
    name:       string
    url:        string
    events:     string | null          // JSON array ou NULL
    active:     number
    created_at: Date
    updated_at: Date
}

function rowToWebhook(row: TenantWebhookRow): TenantWebhook {
    let events: WebhookEvent[] | null = null
    if (row.events) {
        try { events = JSON.parse(row.events) } catch { events = null }
    }
    return {
        id:        row.id,
        tenantId:  row.tenant_id,
        name:      row.name,
        url:       row.url,
        events,
        active:    Boolean(row.active),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    }
}

export async function createTenantWebhook(data: {
    tenantId: string
    name:     string
    url:      string
    events:   WebhookEvent[] | null
    active?:  boolean
}): Promise<TenantWebhook> {
    const id = uuidv4()
    await execute(
        `INSERT INTO wa_tenant_webhooks (id, tenant_id, name, url, events, active) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, data.tenantId, data.name.trim(), data.url.trim(),
         data.events ? JSON.stringify(data.events) : null,
         data.active !== false ? 1 : 0]
    )
    logger.info({ component: 'TenantWebhookStore', webhookId: id, tenantId: data.tenantId }, 'Webhook créé')
    const wh = await getTenantWebhookById(id)
    if (!wh) throw new Error('Webhook introuvable après création')
    return wh
}

export async function getTenantWebhookById(id: string): Promise<TenantWebhook | null> {
    const rows = await query<TenantWebhookRow>('SELECT * FROM wa_tenant_webhooks WHERE id = ?', [id])
    return rows[0] ? rowToWebhook(rows[0]) : null
}

export async function listTenantWebhooks(tenantId: string): Promise<TenantWebhook[]> {
    const rows = await query<TenantWebhookRow>(
        'SELECT * FROM wa_tenant_webhooks WHERE tenant_id = ? ORDER BY created_at ASC',
        [tenantId]
    )
    return rows.map(rowToWebhook)
}

export async function listActiveTenantWebhooks(tenantId: string): Promise<TenantWebhook[]> {
    const rows = await query<TenantWebhookRow>(
        'SELECT * FROM wa_tenant_webhooks WHERE tenant_id = ? AND active = 1 ORDER BY created_at ASC',
        [tenantId]
    )
    return rows.map(rowToWebhook)
}

export async function updateTenantWebhookEntry(id: string, tenantId: string, data: {
    name?:   string
    url?:    string
    events?: WebhookEvent[] | null
    active?: boolean
}): Promise<void> {
    const fields: string[] = []
    const values: unknown[] = []

    if (data.name   !== undefined) { fields.push('name = ?');   values.push(data.name.trim()) }
    if (data.url    !== undefined) { fields.push('url = ?');    values.push(data.url.trim()) }
    if (data.events !== undefined) { fields.push('events = ?'); values.push(data.events ? JSON.stringify(data.events) : null) }
    if (data.active !== undefined) { fields.push('active = ?'); values.push(data.active ? 1 : 0) }

    if (fields.length === 0) return
    fields.push('updated_at = CURRENT_TIMESTAMP')
    values.push(id, tenantId)

    await execute(
        `UPDATE wa_tenant_webhooks SET ${fields.join(', ')} WHERE id = ? AND tenant_id = ?`,
        values
    )
}

export async function deleteTenantWebhook(id: string, tenantId: string): Promise<void> {
    await execute('DELETE FROM wa_tenant_webhooks WHERE id = ? AND tenant_id = ?', [id, tenantId])
    logger.info({ component: 'TenantWebhookStore', webhookId: id, tenantId }, 'Webhook supprimé')
}
