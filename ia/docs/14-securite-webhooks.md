# Sécurité des Webhooks

Les webhooks Convessa sont signés avec HMAC SHA-256 pour garantir que les requêtes proviennent bien de notre API et n'ont pas été altérées.

---

## 🔐 Configuration du Webhook

### 1. Définir votre URL de webhook

#### Via l'API (recommandé)

```bash
curl -X PATCH "https://api.convessa.dev/api/v1/tenants/me" \
  -H "Authorization: Bearer <votre-token-firebase>" \
  -H "Content-Type: application/json" \
  -d '{
    "webhookUrl": "https://votre-app.com/webhooks/convessa"
  }'
```

#### Réponse

```json
{
  "success": true,
  "message": "Configuration mise à jour",
  "updated": {
    "webhookConfigured": true
  }
}
```

### 2. Supprimer votre webhook

Pour désactiver les webhooks, envoyez `null` :

```bash
curl -X PATCH "https://api.convessa.dev/api/v1/tenants/me" \
  -H "Authorization: Bearer <votre-token-firebase>" \
  -H "Content-Type: application/json" \
  -d '{
    "webhookUrl": null
  }'
```

---

## 🔒 Vérification de la signature

Chaque requête webhook inclut un header `X-Convessa-Signature` contenant une signature HMAC SHA-256 du payload.

### Headers envoyés

```
POST /webhooks/convessa
Content-Type: application/json
User-Agent: Convessa-Webhook/2.0
X-Convessa-Signature: a1b2c3d4e5f6...
X-Convessa-Delivery: 1733233200000
```

| Header | Description |
|--------|-------------|
| `X-Convessa-Signature` | Signature HMAC SHA-256 (hex, 64 caractères) |
| `X-Convessa-Delivery` | Timestamp UNIX (ms) de l'envoi du webhook |

---

## ✅ Implémentation de la vérification

### Node.js / Express

```javascript
const crypto = require('crypto');
const express = require('express');
const app = express();

// IMPORTANT : Utiliser express.raw() pour le body, pas express.json()
// La signature est calculée sur le body brut
app.post('/webhooks/convessa',
  express.raw({ type: 'application/json' }),
  (req, res) => {
    const signature = req.headers['x-convessa-signature'];
    const body = req.body; // Buffer brut
    
    // Votre clé secrète (récupérée de WEBHOOK_SECRET dans votre .env)
    const secret = process.env.WEBHOOK_SECRET;
    
    // Calculer la signature attendue
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(body);
    const expected = hmac.digest('hex');
    
    // Comparaison time-safe
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      console.error('⚠️ Signature invalide - webhook rejeté');
      return res.status(401).send('Invalid signature');
    }
    
    // ✅ Signature valide - traiter le webhook
    const payload = JSON.parse(body.toString());
    console.log('✅ Webhook vérifié :', payload.event);
    
    // Votre logique métier ici
    if (payload.event === 'button.clicked') {
      handleButtonClick(payload);
    } else if (payload.event === 'message.sent') {
      handleMessageSent(payload);
    }
    
    res.status(200).send('OK');
  }
);

app.listen(3000);
```

### Python / Flask

```python
import hmac
import hashlib
from flask import Flask, request, abort

app = Flask(__name__)

WEBHOOK_SECRET = 'votre-webhook-secret'

@app.route('/webhooks/convessa', methods=['POST'])
def convessa_webhook():
    signature = request.headers.get('X-Convessa-Signature', '')
    body = request.get_data()  # Bytes bruts
    
    # Calculer la signature attendue
    expected = hmac.new(
        WEBHOOK_SECRET.encode('utf-8'),
        body,
        hashlib.sha256
    ).hexdigest()
    
    # Comparaison time-safe
    if not hmac.compare_digest(signature, expected):
        print('⚠️ Signature invalide - webhook rejeté')
        abort(401)
    
    # ✅ Signature valide - traiter le webhook
    payload = request.json
    print(f'✅ Webhook vérifié : {payload["event"]}')
    
    # Votre logique métier
    if payload['event'] == 'button.clicked':
        handle_button_click(payload)
    elif payload['event'] == 'message.sent':
        handle_message_sent(payload)
    
    return 'OK', 200

if __name__ == '__main__':
    app.run(port=3000)
```

### PHP

```php
<?php

$secret = getenv('WEBHOOK_SECRET');
$signature = $_SERVER['HTTP_X_CONVESSA_SIGNATURE'] ?? '';
$body = file_get_contents('php://input');

// Calculer la signature attendue
$expected = hash_hmac('sha256', $body, $secret);

// Comparaison time-safe
if (!hash_equals($expected, $signature)) {
    error_log('⚠️ Signature invalide - webhook rejeté');
    http_response_code(401);
    exit('Invalid signature');
}

// ✅ Signature valide - traiter le webhook
$payload = json_decode($body, true);
error_log('✅ Webhook vérifié : ' . $payload['event']);

// Votre logique métier
if ($payload['event'] === 'button.clicked') {
    handleButtonClick($payload);
} elseif ($payload['event'] === 'message.sent') {
    handleMessageSent($payload);
}

http_response_code(200);
echo 'OK';
```

---

## 🛡️ Bonnes pratiques de sécurité

### 1. **Toujours vérifier la signature**

Ne JAMAIS traiter un webhook sans vérifier `X-Convessa-Signature`. Un attaquant pourrait envoyer de fausses requêtes à votre endpoint.

### 2. **Stocker le secret de manière sécurisée**

```bash
# .env (ne JAMAIS commit ce fichier)
WEBHOOK_SECRET=votre-secret-ici
```

Le secret est défini côté Convessa via la variable d'environnement `WEBHOOK_SECRET`. Contactez le support pour obtenir votre secret.

### 3. **Utiliser HTTPS uniquement**

```bash
# ✅ Bon
https://votre-app.com/webhooks/convessa

# ❌ Dangereux (interceptable)
http://votre-app.com/webhooks/convessa
```

### 4. **Vérifier le timestamp**

Rejetez les webhooks trop anciens pour éviter les attaques par rejeu (replay attacks) :

```javascript
const deliveryTime = parseInt(req.headers['x-convessa-delivery']);
const now = Date.now();
const maxAge = 5 * 60 * 1000; // 5 minutes

if (now - deliveryTime > maxAge) {
  console.warn('⚠️ Webhook trop ancien - rejeté');
  return res.status(401).send('Webhook expired');
}
```

### 5. **Répondre rapidement (< 5s)**

Les webhooks sont envoyés en fire-and-forget avec un timeout de 10s. Répondez vite avec `200 OK` puis traitez en arrière-plan :

```javascript
app.post('/webhooks/convessa', async (req, res) => {
  // Vérifier la signature
  if (!verifySignature(req)) {
    return res.status(401).send('Invalid signature');
  }
  
  // ✅ Répondre immédiatement
  res.status(200).send('OK');
  
  // Traiter en arrière-plan
  processWebhookAsync(req.body).catch(err => {
    console.error('Erreur traitement webhook:', err);
  });
});
```

### 6. **Idempotence**

Convessa peut envoyer le même webhook plusieurs fois (reconnexions, retries). Utilisez `messageId` ou un autre identifiant unique pour détecter les doublons :

```javascript
const processed = new Set(); // ou Redis

app.post('/webhooks/convessa', (req, res) => {
  const { messageId, event } = req.body;
  const key = `${event}:${messageId}`;
  
  if (processed.has(key)) {
    console.log('Webhook déjà traité - ignoré');
    return res.status(200).send('OK');
  }
  
  processed.add(key);
  
  // Traiter le webhook
  handleWebhook(req.body);
  res.status(200).send('OK');
});
```

---

## 📊 Types d'événements webhook

| Événement | Description |
|-----------|-------------|
| `button.clicked` | Un utilisateur a sélectionné une option dans le menu interactif |
| `message.sent` | Un message a été envoyé avec succès |
| `message.failed` | L'envoi d'un message a échoué |
| `tenant.connected` | Votre session WhatsApp est connectée |

---

## 🧪 Tester votre webhook localement

### Avec ngrok

```bash
# 1. Installer ngrok
npm install -g ngrok

# 2. Démarrer votre serveur local
node server.js  # Port 3000

# 3. Exposer votre localhost
ngrok http 3000
```

ngrok affiche une URL publique comme `https://abc123.ngrok.io`. Configurez-la comme webhook :

```bash
curl -X PATCH "https://api.convessa.dev/api/v1/tenants/me" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"webhookUrl": "https://abc123.ngrok.io/webhooks/convessa"}'
```

### Simuler un webhook (développement)

```bash
# Calculer la signature
SECRET="votre-secret"
PAYLOAD='{"event":"button.clicked","buttonId":"test"}'
SIGNATURE=$(echo -n "$PAYLOAD" | openssl dgst -sha256 -hmac "$SECRET" | cut -d' ' -f2)

# Envoyer le webhook
curl -X POST "http://localhost:3000/webhooks/convessa" \
  -H "Content-Type: application/json" \
  -H "X-Convessa-Signature: $SIGNATURE" \
  -H "X-Convessa-Delivery: $(date +%s)000" \
  -d "$PAYLOAD"
```

---

## ❓ FAQ

### Comment obtenir le secret de webhook ?

Le secret est défini côté serveur Convessa via `WEBHOOK_SECRET`. Contactez le support ou consultez votre documentation d'intégration pour l'obtenir.

### Que faire si je ne reçois pas les webhooks ?

1. Vérifiez que votre URL est accessible publiquement (pas de localhost)
2. Vérifiez les logs de votre serveur pour voir si les requêtes arrivent
3. Testez avec ngrok pour débugger localement
4. Vérifiez que votre endpoint répond `200 OK` en moins de 10s

### Puis-je utiliser plusieurs webhooks ?

Non, un seul webhook par tenant. Si vous avez besoin de notifier plusieurs services, créez un proxy qui redistribue :

```javascript
app.post('/webhooks/convessa', (req, res) => {
  res.status(200).send('OK'); // Répondre vite
  
  // Redistribuer aux différents services
  Promise.all([
    notifyService1(req.body),
    notifyService2(req.body),
    notifyService3(req.body),
  ]).catch(console.error);
});
```

---

## 📚 Ressources complémentaires

- [Messages interactifs avec liste déroulante](13-messages-interactifs.md)
- [Référence API complète](08-reference-api.md)
- [Intégration avancée](10-integration-avancee.md)

---

**💡 Besoin d'aide ?** Contactez notre support depuis [convessa.dev/contact](https://convessa.dev/contact)
