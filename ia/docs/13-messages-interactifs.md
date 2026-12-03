# Messages interactifs avec liste déroulante

Les messages interactifs permettent d'afficher un **menu déroulant** à vos contacts WhatsApp. Cette fonctionnalité est idéale pour :
- 🔐 **Codes OTP** : avec options "Copier le code" et "Je n'ai pas demandé ce code"
- 📋 **Confirmations** : "Oui", "Non", "Plus tard"
- 🎯 **Call-to-action** : "Voir l'offre", "Contacter le support", "En savoir plus"

> **Note technique** : L'API Convessa utilise le type `listMessage` (menu déroulant WhatsApp) pour les messages interactifs. L'ancien format `buttonsMessage` (boutons en ligne) est bloqué par WhatsApp sur les comptes non-Business officiels depuis 2023 — il génère systématiquement une erreur "Invalid media type".

## 📋 Limitations WhatsApp

WhatsApp impose les contraintes suivantes sur les messages interactifs :
- Les options **ne peuvent pas être combinées avec des médias** (images, vidéos, documents)
- Chaque option nécessite un **ID unique** et un **texte d'affichage**
- Maximum **10 options** par message (limite WhatsApp pour `listMessage`)

---

## 🚀 Envoi d'un message interactif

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
      { "id": "option_1", "text": "Option 1" },
      { "id": "option_2", "text": "Option 2" },
      { "id": "option_3", "text": "Option 3" }
    ]
  }
}
```

Le contact reçoit un message avec un bouton **"Voir les options"** qui ouvre un menu déroulant listant toutes les options disponibles.

### Champs

| Champ | Type | Requis | Description |
|-------|------|--------|-------------|
| `buttons.body` | string | ✅ | Texte principal affiché au-dessus du menu |
| `buttons.footer` | string | ❌ | Texte secondaire affiché en bas (optionnel) |
| `buttons.buttons` | array | ✅ | Liste des options (1 à 10 max) |
| `buttons.buttons[].id` | string | ✅ | Identifiant unique de l'option (retourné dans le webhook) |
| `buttons.buttons[].text` | string | ✅ | Texte affiché dans le menu |

---

## 🔐 Exemple : Message OTP

Voici un exemple complet pour un code de vérification OTP :

```bash
curl -X POST "https://convessa.epac-uac-optica-chapter.bj/api/v1/send" \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: pk_convessa_..." \
  -d '{
    "to": "22960000000",
    "buttons": {
      "body": "Votre code UJAM est 414377. Valable 10 minutes.",
      "footer": "Ne partagez jamais ce code",
      "buttons": [
        { "id": "copy_code", "text": "Copier le code" },
        { "id": "not_me", "text": "Pas ma demande" }
      ]
    }
  }'
```

### Résultat dans WhatsApp

Le destinataire reçoit :

```
Votre code UJAM est 414377. Valable 10 minutes.

[ Voir les options ▼ ]

Ne partagez jamais ce code
```

En appuyant sur "Voir les options" :

```
  ┌────────────────────────┐
  │  Options               │
  │                        │
  │  ○  Copier le code     │
  │  ○  Pas ma demande     │
  └────────────────────────┘
```

---

## 🎯 Exemple : Confirmation d'action

```javascript
const axios = require('axios');

async function sendConfirmation(phone, actionName) {
  const response = await axios.post(
    'https://convessa.epac-uac-optica-chapter.bj/api/v1/send',
    {
      to: phone,
      buttons: {
        body: `Voulez-vous confirmer : ${actionName} ?`,
        buttons: [
          { id: 'confirm_yes',   text: 'Oui, confirmer' },
          { id: 'confirm_no',    text: 'Non, annuler' },
          { id: 'confirm_later', text: 'Plus tard' }
        ]
      }
    },
    {
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': 'pk_convessa_...'
      }
    }
  );

  return response.data;
}

// Utilisation
await sendConfirmation('22960000000', 'suppression de votre compte');
```

---

## 🔔 Exemple : Notification avec actions

```python
import requests

def send_notification_with_actions(phone, title, message):
    url = "https://convessa.epac-uac-optica-chapter.bj/api/v1/send"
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
                {"id": "view_details", "text": "Voir les détails"},
                {"id": "dismiss",      "text": "Ignorer"}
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
| Option sans `id` | `Le bouton [X] nécessite un 'id' unique` |
| Option sans `text` | `Le bouton [X] nécessite un 'text'` |
| Options + média | `Les boutons ne peuvent pas être combinés avec des médias` |

---

## 🔄 Gestion des réponses utilisateur

Lorsqu'un utilisateur sélectionne une option dans le menu, vous recevez la réponse via :

### 1. **Webhook** (recommandé)

Configurez votre webhook dans votre dashboard. Vous recevrez automatiquement une notification POST à chaque sélection :

```json
{
  "event": "button.clicked",
  "tenantId": "uuid-du-tenant",
  "from": "22960000000@s.whatsapp.net",
  "buttonId": "copy_code",
  "buttonText": "Copier le code",
  "timestamp": "2024-12-03T10:30:00.000Z",
  "messageId": "3EB0C7..."
}
```

Le champ `buttonId` contient l'`id` que vous avez défini dans votre requête.

#### Exemple de handler webhook (Node.js/Express)

```javascript
app.post('/webhook/whatsapp', (req, res) => {
  const { event, from, buttonId, buttonText } = req.body;
  
  if (event === 'button.clicked') {
    console.log(`Option sélectionnée : ${buttonId} par ${from}`);
    
    if (buttonId === 'copy_code') {
      // L'utilisateur a copié le code OTP — pas d'action côté serveur nécessaire
      console.log('Code copié par l\'utilisateur');
    } else if (buttonId === 'not_me') {
      // Alerte de sécurité !
      handleSecurityAlert(from);
    }
  }
  
  // Toujours renvoyer 200 OK rapidement
  res.status(200).send('OK');
});

function handleSecurityAlert(phone) {
  console.error(`Alerte sécurité : OTP non demandé par ${phone}`);
  // Marquer le compte, envoyer une notif admin, etc.
  sendMessage(phone, "Votre compte a été sécurisé. Si ce n'était pas vous, contactez le support immédiatement.");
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
        button_id   = data['buttonId']
        from_number = data['from']
        
        if button_id == 'confirm_yes':
            process_confirmation(from_number, confirmed=True)
        elif button_id == 'confirm_no':
            process_confirmation(from_number, confirmed=False)
        elif button_id == 'not_me':
            handle_security_alert(from_number)
    
    return jsonify({"status": "ok"}), 200
```

### 2. **Socket.io** (temps réel)

```javascript
const io = require('socket.io-client');

const socket = io('wss://convessa.epac-uac-optica-chapter.bj', {
  auth: { apiKey: 'pk_convessa_...' }
});

socket.on('button_response', (data) => {
  console.log('Option sélectionnée !', {
    from:       data.from,
    buttonId:   data.buttonId,
    buttonText: data.buttonText,
    timestamp:  data.timestamp
  });
});
```

### 3. **Champs de la réponse**

| Champ | Type | Description |
|-------|------|-------------|
| `event` | string | Toujours `"button.clicked"` |
| `tenantId` | string | ID de votre session (UUID) |
| `from` | string | Numéro WhatsApp de l'utilisateur (format JID) |
| `buttonId` | string | ID de l'option sélectionnée (celui que vous avez défini) |
| `buttonText` | string | Texte de l'option sélectionnée |
| `timestamp` | string | ISO 8601 timestamp de la sélection |
| `messageId` | string \| null | ID du message WhatsApp source |

---

## 📊 Cas d'usage avancés

### Enquête de satisfaction

```json
{
  "to": "22960000000",
  "buttons": {
    "body": "Comment évaluez-vous notre service ?",
    "buttons": [
      { "id": "rating_good",    "text": "Très satisfait" },
      { "id": "rating_neutral", "text": "Neutre" },
      { "id": "rating_bad",     "text": "Insatisfait" }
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
      { "id": "tech_support", "text": "Support technique" },
      { "id": "billing",      "text": "Facturation" },
      { "id": "other",        "text": "Autre question" }
    ]
  }
}
```

### Message de parrainage

```json
{
  "to": "22960000000",
  "buttons": {
    "body": "Parrainez un ami et gagnez 500 FCFA de crédit !",
    "footer": "Offre valable jusqu'au 31/12/2024",
    "buttons": [
      { "id": "share_code", "text": "Partager mon code" },
      { "id": "view_terms", "text": "Voir les conditions" }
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
       │                 ┌──────────────┐                  │
       └─────────────────│   Webhook    │<─────────────────┘
         Reçoit réponse  │   Handler    │   Sélection d'option
                         └──────────────┘
```

### Exemple complet : Workflow OTP

```javascript
// 1. Envoyer le code OTP avec menu interactif
async function sendOTP(phone, code) {
  const response = await fetch('https://convessa.epac-uac-optica-chapter.bj/api/v1/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': process.env.CONVESSA_API_KEY
    },
    body: JSON.stringify({
      to: phone,
      buttons: {
        body: `Votre code de sécurité est *${code}*. Valable 10 minutes.`,
        footer: "Ne partagez jamais ce code",
        buttons: [
          { id: 'copy_code', text: 'Copier le code' },
          { id: 'not_me',    text: "Ce n'est pas moi" }
        ]
      }
    })
  });
  
  return response.json();
}

// 2. Gérer la réponse webhook
app.post('/webhook/whatsapp', (req, res) => {
  const { event, from, buttonId } = req.body;
  
  if (event === 'button.clicked' && buttonId === 'not_me') {
    // Alerte de sécurité
    securityAlert(from, 'Tentative OTP non autorisée');
    sendMessage(from, "Votre compte a été sécurisé. Contactez le support si nécessaire.");
  }
  
  res.status(200).send('OK');
});
```

---

## ❓ FAQ

### Pourquoi les boutons s'affichent-ils comme un menu déroulant et non des boutons en ligne ?

WhatsApp a désactivé le format `buttonsMessage` (boutons en ligne) pour les comptes non-Business officiels. Convessa utilise à la place le `listMessage` (menu déroulant), qui fonctionne de façon fiable sur tous les clients WhatsApp. L'interface est différente mais le fonctionnement est identique : le contact sélectionne une option et vous recevez son choix via webhook.

### Puis-je combiner options et images ?

Non, WhatsApp ne permet pas de combiner des messages interactifs avec des médias. Si vous envoyez `buttons` et `media` dans la même requête, vous recevrez l'erreur :
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Les boutons ne peuvent pas être combinés avec des médias"
  }
}
```

### Les options fonctionnent-elles dans les groupes ?

Oui, vous pouvez envoyer des messages interactifs dans les groupes WhatsApp. Chaque membre peut sélectionner individuellement une option. Le webhook indique le numéro de la personne qui a répondu via le champ `from`.

### Les options expirent-elles ?

Non, les options restent sélectionnables indéfiniment dans WhatsApp. Si vous voulez "désactiver" une action après un délai, gérez cela côté serveur en vérifiant l'heure de réception dans votre webhook.

---

## 📚 Ressources complémentaires

- [Référence API complète](08-reference-api.md)
- [Configuration des webhooks](10-integration-avancee.md)
- [Gestion des erreurs](09-erreurs-et-limites.md)

---

**💡 Besoin d'aide ?** Contactez notre support depuis votre dashboard Convessa.
