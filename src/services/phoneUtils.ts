/**
 * phoneUtils.ts - Normalisation des numéros de téléphone pour WhatsApp.
 *
 * WhatsApp attend le format E.164 sans le + :
 *   indicatif pays + numéro local sans zéro de tête
 *
 * ── Cas Bénin post-réforme 2023 ───────────────────────────────────────────────
 * Le Bénin est passé à 10 chiffres locaux. Les numéros commencent désormais par
 * 01, 02, 04, 05, etc. WhatsApp enregistre ces numéros avec le préfixe :
 *   22901XXXXXXXX  (12 chiffres) → format valide post-réforme
 *   229XXXXXXXX    (11 chiffres) → ancien format (encore actif)
 *
 * On NE retire plus le "01" automatiquement. Le numéro saisi est conservé tel quel
 * après nettoyage des séparateurs.
 */

/**
 * Règles pays : indicatif → longueur(s) attendue(s) du numéro complet (indicatif inclus).
 */
const COUNTRY_RULES: Record<string, { localLength: number; stripPrefixes?: string[] }> = {
  '229': { localLength: 8  }, // Bénin - 229XXXXXXXX (ancien) OU 22901XXXXXXXX (nouveau) - les deux valides
  '225': { localLength: 10 }, // Côte d'Ivoire
  '221': { localLength: 9  }, // Sénégal
  '226': { localLength: 8  }, // Burkina Faso
  '227': { localLength: 8  }, // Niger
  '228': { localLength: 8  }, // Togo
  '237': { localLength: 9  }, // Cameroun
  '224': { localLength: 9  }, // Guinée
  '223': { localLength: 8  }, // Mali
  '212': { localLength: 9  }, // Maroc
  '33':  { localLength: 9  }, // France
  '32':  { localLength: 9  }, // Belgique
  '1':   { localLength: 10 }, // USA/Canada
  '44':  { localLength: 10 }, // Royaume-Uni
}

/**
 * Normalise un numéro de téléphone vers le format attendu par WhatsApp :
 * chiffres purs, sans +, sans zéro de tête local, sans préfixes opérateurs.
 *
 * @param raw - Numéro brut saisi par l'utilisateur (n'importe quel format)
 * @returns Numéro nettoyé prêt à être utilisé comme JID WhatsApp (sans @s.whatsapp.net)
 */
export function normalizePhone(raw: string): string {
    // 1. Retirer tout sauf les chiffres et le + en début
    const stripped = raw.trim().replace(/[\s\-().]/g, '')

    // 2. Retirer le + initial
    const digits = stripped.replace(/^\+/, '')

    // 3. Trouver l'indicatif pays correspondant (du plus long au plus court)
    const sortedCodes = Object.keys(COUNTRY_RULES).sort((a, b) => b.length - a.length)
    for (const code of sortedCodes) {
        if (digits.startsWith(code)) {
            const rule = COUNTRY_RULES[code]!
            const local = digits.slice(code.length) // partie après l'indicatif

            // Supprimer le zéro de tête local si le numéro est trop long d'1 chiffre
            // (ex: 0XXXXXXXX → XXXXXXXX) — mais PAS pour les préfixes comme "01" béninois
            if (local.startsWith('0') && local.length === rule.localLength + 1 && !local.startsWith('01')) {
                return code + local.slice(1)
            }

            // Retourner tel quel — le numéro complet est déjà correct
            return digits
        }
    }

    // 4. Pas d'indicatif connu détecté - retirer juste le zéro de tête s'il existe
    if (digits.startsWith('0') && !digits.startsWith('01')) {
        return digits.slice(1)
    }

    return digits
}

/**
 * Convertit un numéro normalisé en JID WhatsApp complet.
 */
export function toWhatsAppJid(phone: string): string {
    return `${normalizePhone(phone)}@s.whatsapp.net`
}

/**
 * Convertit un numéro déjà normalisé (format WhatsApp, ex: "22951999358")
 * vers le format E.164 attendu par Firebase Auth (ex: "+2290151999358").
 *
 * Pourquoi c'est nécessaire : WhatsApp accepte les numéros béninois au format
 * "court" (préfixe opérateur "01" retiré), mais la validation libphonenumber
 * utilisée par Firebase Auth ne connaît pas le nouveau plan de numérotation à
 * 8 chiffres et rejette ces numéros comme trop courts (TOO_SHORT /
 * auth/invalid-phone-number). Firebase a donc besoin qu'on lui réinjecte le
 * préfixe opérateur qui avait été retiré pour WhatsApp.
 *
 * @param normalizedPhone - Numéro déjà passé par normalizePhone() (sans +)
 * @returns Numéro au format E.164 (avec +) prêt à être envoyé à Firebase
 */
export function toFirebaseE164(normalizedPhone: string): string {
    // Le numéro est déjà complet (avec 01 si nécessaire) - juste ajouter le +
    return `+${normalizedPhone}`
}