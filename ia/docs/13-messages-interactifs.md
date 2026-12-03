# Messages interactifs avec boutons

Les messages interactifs permettent d'ajouter des boutons cliquables à vos messages WhatsApp. Cette fonctionnalité est idéale pour :
- 🔐 **Codes OTP** : avec boutons "Copier le code" et "Je n'ai pas demandé ce code"
- 📋 **Confirmations** : "Oui", "Non", "Plus tard"
- 🎯 **Call-to-action** : "Voir l'offre", "Contacter le support", "En savoir plus"

## 📋 Limitations WhatsApp

WhatsApp impose les contraintes suivantes sur les messages avec boutons :
- **Maximum 3 boutons** par message
- Les boutons **ne peuvent pas être combinés avec des médias** (images, vidéos, documents)
- Chaque bouton nécessite un **ID unique** et un **texte d'affichage**

---

## 🚀 Envoi d'un message avec boutons

### Structure de la requête

```http
POST /api/v1/send
Content-Type: application/json
X-Api-Key: pk_convessa_...

{
  "to": "22960000000",
  "buttons": {
    "body": "Texte principal du message",
    "footer": "Texte de bas de page (optionnel)",
    "buttons": [
      { "id": "btn_1", "text": "Bouton 1" },
      { "id": "btn_2", "text": "Bouton 2" },
      { "id": "btn_3", "text": "Bouton 3" }
    ]
  }
}
```

### Champs

| Champ | Type | Requis | Description |
|-------|------|--------|-------------|
| `buttons.body` | string | ✅ | Texte principal affiché au-dessus des boutons |
| `buttons.footer` | string | ❌ | Texte secondaire affiché en bas (optionnel) |
| `buttons.buttons` | array | ✅ | Liste des boutons (1 à 3 max) |
| `buttons.buttons[].id` | string | ✅ | Identifiant unique du bouton (pour tracking) |
| `buttons.buttons[].text` | string | ✅ | Texte affiché sur le bouton |

---

## 🔐 Exemple : Message OTP

Voici un exemple complet pour un code de vérification OTP :

```bash
curl -X POST "https://api.convessa.dev/api/v1/send" \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: pk_convessa_..." \
  -d '{
    "to": "22960000000",
    "buttons": {
      "body": "414377 est votre code de sécurité. Saisissez le code pour vérifier votre compte.",
      "footer": "Ne partagez jamais ce code",
      "buttons": [
        { "id": "copy_code", "text": "📋 Copier le code" },
        { "id": "not_requested", "text": "🚫 Je n'\''ai pas demandé de code" }
      ]
    }
  }'
```

### Résultat dans WhatsApp

Le destinataire reçoit :

```
414377 est votre code de sécurité.
Saisissez le code pour vérifier votre compte.

[📋 Copier le code]
[🚫 Je n'ai pas demandé de code]

Ne partagez jamais ce code
```

---

## 🎯 Exemple : Confirmation d'action

```javascript
const axios = require('axios');

async function sendConfirmationButton(phone, actionName) {
  const response = await axios.post('https://api.convessa.dev/api/v1/send', {
    to: phone,
    buttons: {
      body: `Voulez-vous confirmer : ${actionName} ?`,
      buttons: [
        { id: 'confirm_yes', text: '✅ Oui' },
        { id: 'confirm_no', text: '❌ Non' },
        { id: 'confirm_later', text: '⏰ Plus tard' }
      ]
    }
  }, {
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': 'pk_convessa_...'
    }
  });

  return response.data;
}

// Utilisation
await sendConfirmationButton('22960000000', 'suppression de votre compte');
```

---

## 🔔 Exemple : Notification avec actions

```python
import requests

def send_notification_with_actions(phone, title, message):
    url = "https://api.convessa.dev/api/v1/send"
    headers = {
        "Content-Type": "application/json",
        "X-Api-Key": "pk_convessa_..."
    }
    payload = {
        "to": phone,
        "buttons": {
            "body": f"📢 {title}\n\n{message}",
            "footer": "Notification système",
            "buttons": [
                {"id": "view_details", "text": "👁️ Voir les détails"},
                {"id": "dismiss", "text": "✖️ Ignorer"}
            ]
        }
    }
    
    response = requests.post(url, json=payload, headers=headers)
    return response.json()

# Utilisation
send_notification_with_actions(
    phone="22960000000",
    title="Nouvelle commande",
    message="Vous avez reçu une nouvelle commande #12345"
)
```

---

## ⚠️ Règles de validation

L'API effectue les validations suivantes :

| Validation | Erreur retournée |
|------------|-----------------|
| `buttons` n'est pas un objet | `'buttons' doit être un objet` |
| `buttons.body` absent ou vide | `'buttons.body' est requis` |
| `buttons.buttons` n'est pas un tableau | `'buttons.buttons' doit être un tableau` |
| Tableau vide | `doit contenir au moins 1 bouton` |
| Plus de 3 boutons | `WhatsApp n'autorise que 3 boutons maximum` |
| Bouton sans `id` | `Le bouton [X] nécessite un 'id' unique` |
| Bouton sans `text` | `Le bouton [X] nécessite un 'text'` |
| Boutons + média | `Les boutons ne peuvent pas être combinés avec des médias` |

---

## 🔄 Gestion des réponses utilisateur

Lorsqu'un utilisateur clique sur un bouton, vous recevez la réponse via :

### 1. **Webhook** (recommandé)

Configurez votre webhook dans votre dashboard. Vous recevrez automatiquement une notification POST à chaque clic sur un bouton :

```json
{
  "event": "button.clicked",
  "tenantId": "uuid-du-tenant",
  "from": "22960000000@s.whatsapp.net",
  "buttonId": "copy_code",
  "buttonText": "📋 Copier le code",
  "timestamp": "2024-12-03T10:30:00.000Z",
  "messageId": "3EB0C7..."
}
```

#### Exemple de handler webhook (Node.js/Express)

```javascript
app.post('/webhook/whatsapp', (req, res) => {
  const { event, from, buttonId, buttonText } = req.body;
  
  if (event === 'button.clicked') {
    console.log(`Bouton cliqué : ${buttonId} par ${from}`);
    console.log(`Texte du bouton : ${buttonText}`);
    
    // Votre logique métier ici
    if (buttonId === 'copy_code') {
      // L'utilisateur a copié le code OTP
      console.log('Code OTP copié - pas d\'action nécessaire');
    } else if (buttonId === 'not_requested') {
      // Alerte de sécurité !
      handleSecurityAlert(from);
    }
  }
  
  // Toujours renvoyer 200 OK rapidement
  res.status(200).send('OK');
});

function handleSecurityAlert(phone) {
  // Marquer le compte, envoyer une notif admin, etc.
  console.error(`⚠️ Alerte sécurité : OTP non demandé par ${phone}`);
  
  // Envoyer un message de confirmation à l'utilisateur
  sendMessage(phone, "🔒 Votre compte a été sécurisé. Si ce n'était pas vous, contactez le support immédiatement.");
}
```

#### Exemple de handler webhook (Python/Flask)

```python
from flask import Flask, request, jsonify

app = Flask(__name__)

@app.route('/webhook/whatsapp', methods=['POST'])
def whatsapp_webhook():
    data = request.json
    
    if data['event'] == 'button.clicked':
        button_id = data['buttonId']
        from_number = data['from']
        
        print(f"Bouton {button_id} cliqué par {from_number}")
        
        # Router selon le bouton
        if button_id == 'confirm_yes':
            process_confirmation(from_number, confirmed=True)
        elif button_id == 'confirm_no':
            process_confirmation(from_number, confirmed=False)
        elif button_id == 'not_me':
            handle_security_alert(from_number)
    
    return jsonify({"status": "ok"}), 200

def process_confirmation(phone, confirmed):
    if confirmed:
        # Logique de confirmation
        print(f"✅ Action confirmée par {phone}")
    else:
        # Logique d'annulation
        print(f"❌ Action annulée par {phone}")
```

### 2. **Socket.io** (temps réel)

Pour les applications nécessitant des réponses en temps réel :

```javascript
const io = require('socket.io-client');

const socket = io('wss://api.convessa.dev', {
  auth: { apiKey: 'pk_convessa_...' }
});

socket.on('connect', () => {
  console.log('✅ Connecté au serveur Socket.io');
});

socket.on('button_response', (data) => {
  console.log('Bouton cliqué !', {
    from: data.from,
    buttonId: data.buttonId,
    buttonText: data.buttonText,
    timestamp: data.timestamp
  });
  
  // Traiter la réponse en temps réel
  if (data.buttonId === 'copy_code') {
    updateUI('Code copié par l\'utilisateur');
  }
});

socket.on('disconnect', () => {
  console.log('⚠️ Déconnecté du serveur');
});
```

### 3. **Champs de la réponse**

| Champ | Type | Description |
|-------|------|-------------|
| `event` | string | Toujours `"button.clicked"` pour un clic sur bouton |
| `tenantId` | string | ID de votre session (UUID) |
| `from` | string | Numéro WhatsApp de l'utilisateur (format JID) |
| `buttonId` | string | ID unique du bouton cliqué (celui que vous avez défini) |
| `buttonText` | string | Texte affiché sur le bouton |
| `timestamp` | string | ISO 8601 timestamp du clic |
| `messageId` | string \| null | ID du message WhatsApp source |

---

## 📊 Cas d'usage avancés

### Message de parrainage

```json
{
  "to": "22960000000",
  "buttons": {
    "body": "🎉 Parrainez un ami et gagnez 500 FCFA de crédit !",
    "footer": "Offre valable jusqu'au 31/12/2024",
    "buttons": [
      { "id": "share_code", "text": "📤 Partager mon code" },
      { "id": "view_terms", "text": "📋 Voir les conditions" }
    ]
  }
}
```

### Enquête de satisfaction

```json
{
  "to": "22960000000",
  "buttons": {
    "body": "Comment évaluez-vous notre service ?",
    "buttons": [
      { "id": "rating_good", "text": "😊 Très satisfait" },
      { "id": "rating_neutral", "text": "😐 Neutre" },
      { "id": "rating_bad", "text": "😞 Insatisfait" }
    ]
  }
}
```

### Support client rapide

```json
{
  "to": "22960000000",
  "buttons": {
    "body": "Bonjour ! Comment puis-je vous aider aujourd'hui ?",
    "footer": "Support client Convessa",
    "buttons": [
      { "id": "tech_support", "text": "🔧 Support technique" },
      { "id": "billing", "text": "💳 Facturation" },
      { "id": "other", "text": "💬 Autre question" }
    ]
  }
}
```

---

## 🛠️ Intégration dans votre système

### Architecture recommandée

```
┌─────────────┐          ┌──────────────┐          ┌──────────────┐
│   Votre     │  Envoie  │   Convessa   │  Envoie  │   WhatsApp   │
│   Backend   │─────────>│     API      │─────────>│ Destinataire │
└─────────────┘          └──────────────┘          └──────────────┘
       ↑                                                    │
       │                                                    │
       │                 ┌──────────────┐                  │
       └─────────────────│   Webhook    │<─────────────────┘
         Reçoit réponse  │   Handler    │   Click bouton
                         └──────────────┘
```

### Exemple complet : Workflow OTP

```javascript
// 1. Générer et envoyer le code OTP
async function sendOTP(phone, code) {
  const response = await fetch('https://api.convessa.dev/api/v1/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': process.env.CONVESSA_API_KEY
    },
    body: JSON.stringify({
      to: phone,
      buttons: {
        body: `${code} est votre code de sécurité. Saisissez le code pour vérifier votre compte.`,
        footer: "Code valable 5 minutes",
        buttons: [
          { id: 'copy_code', text: '📋 Copier le code' },
          { id: 'not_me', text: "🚫 Ce n'est pas moi" }
        ]
      }
    })
  });
  
  return response.json();
}

// 2. Gérer la réponse webhook
app.post('/webhook/whatsapp', (req, res) => {
  const { event, from, buttonResponse } = req.body;
  
  if (event === 'message.received' && buttonResponse) {
    if (buttonResponse.buttonId === 'not_me') {
      // Alerte de sécurité
      securityAlert(from, 'Tentative OTP non autorisée');
      
      // Envoyer message de confirmation
      sendMessage(from, "🔒 Votre compte a été sécurisé. Contactez le support si nécessaire.");
    }
  }
  
  res.status(200).send('OK');
});
```

---

## ❓ FAQ

### Puis-je combiner boutons et images ?

Non, WhatsApp ne permet pas de combiner des boutons avec des médias. Si vous envoyez `buttons` et `media` dans la même requête, vous recevrez l'erreur :
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Les boutons ne peuvent pas être combinés avec des médias"
  }
}
```

### Que se passe-t-il si j'envoie plus de 3 boutons ?

Vous recevrez une erreur de validation :
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "WhatsApp n'autorise que 3 boutons maximum par message"
  }
}
```

### Les boutons fonctionnent-ils dans les groupes ?

Oui, vous pouvez envoyer des messages avec boutons dans les groupes WhatsApp. Chaque membre peut cliquer individuellement sur les boutons.

### Comment tracker quelle personne a cliqué dans un groupe ?

Le webhook vous indique le numéro de la personne qui a cliqué :
```json
{
  "event": "button.clicked",
  "from": "22960000000@s.whatsapp.net",
  "buttonId": "confirm_yes",
  "buttonText": "✅ Oui",
  "timestamp": "2024-12-03T10:30:00.000Z"
}
```

Le champ `from` contient le JID WhatsApp complet de l'utilisateur. Pour extraire juste le numéro :

```javascript
function extractPhone(jid) {
  // Format: "22960000000@s.whatsapp.net" ou "22960000000:19@s.whatsapp.net"
  return jid.split('@')[0].split(':')[0];
}

// Utilisation
app.post('/webhook/whatsapp', (req, res) => {
  const phone = extractPhone(req.body.from);
  console.log('Numéro qui a cliqué :', phone); // "22960000000"
  res.status(200).send('OK');
});
```

### Les boutons expirent-ils après un certain temps ?

Non, les boutons restent cliquables indéfiniment dans WhatsApp. Si vous voulez "désactiver" une action après un délai, gérez cela côté serveur :

```javascript
// Stocker les OTP avec expiration (exemple avec Redis)
const otpStore = new Map(); // ou Redis

function sendOTP(phone, code) {
  // Sauvegarder avec expiration 5 minutes
  otpStore.set(code, {
    phone,
    createdAt: Date.now(),
    valid: true
  });
  
  // Envoyer le message avec boutons
  sendButtonMessage(phone, code);
  
  // Invalider après 5 minutes
  setTimeout(() => {
    const otp = otpStore.get(code);
    if (otp) otp.valid = false;
  }, 5 * 60 * 1000);
}

// Webhook handler
app.post('/webhook/whatsapp', (req, res) => {
  if (req.body.buttonId === 'copy_code') {
    const otp = otpStore.get(extractedCode);
    
    if (!otp || !otp.valid) {
      sendMessage(req.body.from, "⚠️ Ce code a expiré. Demandez-en un nouveau.");
    }
  }
  res.status(200).send('OK');
});
```

---

## 📚 Ressources complémentaires

- [Référence API complète](08-reference-api.md)
- [Configuration des webhooks](10-integration-avancee.md)
- [Gestion des erreurs](09-erreurs-et-limites.md)
- [Socket.io en temps réel](10-integration-avancee.md#socketio)

---

**💡 Besoin d'aide ?** Contactez notre support depuis [convessa.dev/contact](https://convessa.dev/contact)
