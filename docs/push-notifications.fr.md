# Notifications push — préparation 0.37.0

Le centre de notifications en jeu reste fonctionnel. Le planificateur pur `functions/push-events.js` identifie les transitions pertinentes; il n'est pas encore branché au transport FCM et n'envoie aucun message.

## Mise en service

- Firebase Console > Paramètres du projet > Cloud Messaging > Configuration Web > Certificats Web Push : créer une paire si aucune n'existe, et récupérer **uniquement la clé publique VAPID**.
- Utiliser le service worker PWA existant avec la configuration Firebase et la clé publique. Ne demander la permission qu'après un geste explicite. iPhone/iPad : tester depuis l'application ajoutée à l'écran d'accueil.
- Ajouter l'enregistrement et la révocation des appareils côté serveur, authentifiés et bornés; empêcher un jeton de rester associé au mauvais compte après changement d'identité. Inclure la suppression des jetons dans le parcours de confidentialité et respecter les verrous existants.
- Relier les événements aux transactions effectivement validées, pas aux tentatives de transaction; dédupliquer les envois, limiter les destinataires, traiter les jetons expirés, et ne jamais interrompre une partie si FCM échoue.
- Aucun nom, code de salon, carte, résultat privé ou identifiant sur l'écran verrouillé. Le clic ouvre le jeu; le serveur vérifie ensuite l'identité et les droits.
- Tester les permissions refusées, la déconnexion, la désactivation, les tours IA, le relais, les invitations répétées, les doublons, iOS et Android.
- Tant que ces validations manquent, garder le transport désactivé et ne pas annoncer la version 0.37.0 comme déployée.

Documentation : https://firebase.google.com/docs/cloud-messaging/web/get-started et https://firebase.google.com/docs/cloud-messaging/web/receive-messages

## Intégration bêta
Clé VAPID publique intégrée. Réglages > Notifications push : activer, sélectionner les catégories, tester, désactiver. Le test FCM cible uniquement la liaison de l'appareil connecté. L'acceptation FCM n'est pas une preuve de réception. Jusqu'à quatre appareils par profil, expiration 30 jours; renouvellement manuel. Envoi après transaction, sans garantie de livraison et sans nouvelle collection. Déconnexion révoque la liaison locale; un échec de révocation serveur laisse une entrée expirante. Le transport ne doit pas faire échouer un coup validé. Tester les permissions et changements de compte sur appareils réels avant lancement. Déployer functions:room séparément.

## 0.37.1 — diagnostic
Le test local valide l’affichage sans envoi FCM. Le test réseau indique un motif d’échec borné, sans jeton ni identifiant. L’écoute au premier plan est rétablie après reconnexion et avant un test; le service worker en attente peut être activé depuis les réglages. La réception réelle reste à confirmer.

## 0.37.3 — notifications discrètes
Lorsque Tock est visible, les messages FCM actualisent le centre interne, sans alerte système; le test Firebase confirme la réception dans les réglages. Le test local explicitement demandé affiche toujours une bannière. Le service worker vérifie aussi la visibilité avant affichage. Le centre interne conserve à l’écran au maximum cinq éléments, du plus récent au plus ancien selon les dates disponibles (à défaut, première observation locale). Invitations et parties restent accessibles dans leurs menus respectifs. Le compteur et « tout marquer comme lu » concernent les cinq éléments visibles. Aucun changement serveur.
