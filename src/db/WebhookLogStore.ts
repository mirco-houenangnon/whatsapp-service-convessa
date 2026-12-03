/**
 * WebhookLogStore.ts — Journal des appels webhook sortants — MySQL.
 */

import { v4 as uuidv4 } from 'uuid'
import { query, execute } from './connection.js'
import { logger }         from '../services/logger.js'

export type WebhookLogStatus = 'success' | 'failed' | 'timeout'

export interface WebhookLog {
    id:          string
    tenantId:    string
    event:       string
    url:         string
    statusCode:  number | null
    status:      WebhookLogStatus
    durationMs:  number | null
    errorMessage: string | null
    createdAt:   Date
}

interface WebhookLogRow {
    id:            string
    tenant_id:     string
    event:         string
    url:           string
    status_code:   number | null
    status:        WebhookLogStatus
    duration_ms:   number | null
    error_message: string | null
    created_at:    Date
}

function rowToLog(row: WebhookLogRow): WebhookLog {
    return {
        id:           row.id,
        tenantId:     row.tenant_id,
        event:        row.event,
        url:          row.url,
        statusCode:   row.status_code,
        status:       row.status,
        durationMs:   row.duration_ms,
        errorMessage: row.error_message,
        createdAt:    row.created_at,
    }
}

export async function createWebhookLog(data: {
    tenantId:     string
    event:        string
    url:          string
    statusCode:   number | null
    status:       WebhookLogStatus
    durationMs:   number | null
    errorMessage: string | null
}): Promise<void> {
    const id = uuidv4()
    await execute(
        `INSERT INTO wa_webhook_logs (id, tenant_id, event, url, status_code, status, duration_ms, error_message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, data.tenantId, data.event, data.url, data.statusCode, data.status, data.durationMs, data.errorMessage ?? null]
    ).catch(err => logger.warn({ component: 'WebhookLogStore', err }, 'Erreur insertion webhook log'))
}

export async function listWebhookLogsForTenant(tenantId: string, limit = 50): Promise<WebhookLog[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit) || 50))
    const rows = await query<WebhookLogRow>(
        `SELECT * FROM wa_webhook_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ${safeLimit}`,
        [tenantId]
    )
    return rows.map(rowToLog)
}
