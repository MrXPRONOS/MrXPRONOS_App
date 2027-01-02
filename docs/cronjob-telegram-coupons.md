# Envoi des coupons Telegram toutes les 15 minutes avec cron-job.org

Le workflow à déclencher est `.github/workflows/bsd-v2-telegram-hourly.yml`.
Le registre Cloudflare D1 conserve les réservations et les confirmations Telegram. Les envois restent sérialisés par le workflow.

## Configuration de la tâche cron-job.org

- Nom : `Mr XPRONOS — Envoi des coupons Telegram`
- URL : `https://api.github.com/repos/MrXPRONOS/MrXPRONOS_App/actions/workflows/bsd-v2-telegram-hourly.yml/dispatches`
- Méthode : `POST`
- Fuseau : UTC (Togo)
- Fréquence : **chaque heure, aux minutes 05, 20, 35 et 50**.

En-têtes HTTP :

```text
Accept: application/vnd.github+json
Authorization: Bearer <JETON_GITHUB_PRIVÉ>
X-GitHub-Api-Version: 2022-11-28
Content-Type: application/json
```

Le jeton fine-grained GitHub doit avoir `Actions: Read and write` pour **MrXPRONOS/MrXPRONOS_App**. Ne pas le publier ou le coller dans une discussion.

Corps JSON :

```json
{
  "ref": "main",
  "inputs": {
    "trigger_source": "cron-job.org"
  }
}
```

## Fonctionnement

cron-job.org est le seul déclencheur récurrent. Les lancements manuels vont par défaut au canal de test. Sur un push de code, le workflow vérifie la lecture de l’historique et exécute une simulation sans envoi ni réservation.

- Les sélections PRO/VIP doivent toujours être autorisées par le flux BSD V2 et atteindre au moins 79 % de confiance. Les observations exclues restent exclues.
- Une cote supérieure à 1,50 reste disponible en simple. La fenêtre habituelle commence un peu moins de 120 minutes avant le match.
- Entre 1,20 et 1,50 inclus, le moteur forme d’abord des paires de rencontres distinctes, avec un écart maximal de 24 h. Un match qui reste seul peut sortir en simple si sa sélection le permet. Ces deux formats sont proposés moins de 65 minutes avant le premier coup d’envoi.
- Les retards peuvent être rattrapés jusqu’à 15 minutes avant le match. Le lot de nuit reste limité à 20 h UTC, avec des paires séparées de celles du jour.
- Le moteur lit les identifiants déjà réservés ou publiés pour ce canal via le secret CLOUDFLARE_API_TOKEN utilisé par la validation. Si la lecture échoue, il suspend les choix de 1,20 à 1,50. Le verrou atomique via OIDC reste obligatoire pour tout envoi.
- Une préparation ratée ou un rejet explicite de Telegram permet de libérer le verrou et de réessayer au prochain passage. Une réponse incertaine conserve la réservation pour éviter les doublons.

## Diagnostic

Dans GitHub Actions, consulter la ligne BSD_V2_TELEGRAM du job en production. Le compteur feed_today donne le nombre de matchs présents dans le flux pour la date UTC, y compris ceux déjà joués. Le compteur fallback_sent est inclus dans sent. Le total publié est sent + combos_sent.

Un état no_selection_today signifie que le flux ne contient aucun match retenu ce jour-là. Vérifier la date generated_at, les rejets dans data.json et la dernière génération BSD. Un flux de plus de 36 h bloque la diffusion. Les états outside_window_or_not_eligible et no_new_ticket_due indiquent qu’il n’y a rien de nouveau à publier à cet instant. En cas d’erreur, vérifier les réservations et le canal avant toute intervention manuelle.

La simulation hors ligne avec `python bsd/bsd_v2_telegram.py --dry-run` applique les mêmes règles horaires sans lire les réservations. Elle indique les candidats potentiels, sans certifier une livraison.
