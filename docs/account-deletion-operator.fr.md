# Suppression de compte — procédure opérateur

Statut : procédure de travail, non activée. Ne pas utiliser pour effacer un compte réel avant validation du parcours complet, des durées de conservation et des autorisations d'exploitation.

## 1. Réception et suivi

- Vérifier que la demande provient du compte authentifié et a été confirmée. Une demande hors ligne ou une perte d'accès nécessite une procédure de vérification distincte, à définir.
- Conserver le verrou de suppression et l'état de traitement. Ne pas réactiver un compte ou supprimer son verrou pour débloquer une tâche échouée.
- Le traitement interne révoque les sessions, désactive l'identité et nettoie les données par pages. Une erreur doit rester visible au responsable et être réessayée de manière bornée.
- Ne pas promettre que le compte est effacé au stade de réception, de traitement ou de révision.

## 2. Rapport de révision

Le module interne prepareDeletionReview exige un inventaire terminé et une révocation confirmée. Il peut retirer un document parent de statistiques vide; il ne supprime pas les signalements ni l'identité Auth.

| Indicateur du rapport | Action de l'opérateur |
| --- | --- |
| incomplete-inventory | Arrêter la finalisation. Corriger l'erreur ou poursuivre l'inventaire par pages. La limite actuelle de vérification est de 1 000 documents par scan; au-delà, une vérification paginée durable doit être mise en place. |
| owned-records | Examiner les documents propres au compte qui subsistent. Ne pas supprimer un parent sans vérifier ses descendants. |
| structured-references | Examiner les références exactes à l'identité dans les documents partagés. Ne pas se fier aux pseudos seuls. |
| descendants | Identifier le schéma et la propriété des sous-collections. Ne pas lancer de suppression récursive générique. |
| moderation-retention | Réviser les signalements et justifier les renseignements encore nécessaires; définir un accès restreint et une échéance de destruction. Ne pas effacer automatiquement les dossiers ouverts. |
| inventory-review-flags | Examiner les situations relevées pendant le traitement, même si les références structurées sont maintenant absentes. |
| manual-retention-and-history-review | Vérifier les anciens historiques, les résultats des autres joueurs, les journaux et sauvegardes, ainsi que les décisions de conservation. Cet indicateur est toujours présent pour l'instant. |

Un rapport avec knownRecordsClear=true ne suffit pas à autoriser la suppression de l'identité. authDeletionAuthorized reste false.

## 3. Historiques et exceptions

- Distinguer les noms d'affichage historiques, les références UID exactes et les identifiants indirects. Une place de jeu peut avoir changé de propriétaire; ne pas attribuer tous les anciens coups d'une place au dernier titulaire.
- Ne pas supprimer arbitrairement une partie collective ou les statistiques d'un autre joueur.
- Les durées du document account-retention-review.fr.md sont des propositions, non des paramètres actifs. Définir les décisions approuvées et les exceptions avant la mise en service.
- Toute exception doit identifier la catégorie, la nécessité, le responsable, l'accès autorisé, l'échéance et la méthode de destruction. Limiter les données de justification; ne pas recopier les renseignements à effacer dans un nouveau journal.
- Ne pas conserver un signalement ouvert sans réexamen. Une conservation justifiée doit être traitée explicitement par le futur mécanisme de finalisation, et non ignorée dans le rapport.

## 4. Conditions de finalisation (à implémenter)

- Autorisation opérateur distincte des commandes du joueur, authentifiée et limitée aux comptes habilités; pas de simple booléen fourni par le client.
- Décision documentée, liée à la demande et à la version du rapport. Révoquer l'approbation si l'état du dossier change; vérifier à nouveau les données avant tout acte irréversible.
- Vérifier l'identité Auth désactivée et sa correspondance avec la demande. Empêcher la réutilisation d'un UID pendant le traitement.
- Prévoir un état durable avant l'appel Auth, une reprise en cas de panne entre l'appel et l'enregistrement du résultat et la confirmation indépendante de l'absence de l'identité.
- Maintenir le verrou après suppression de l'identité jusqu'à résolution du risque de session résiduelle et de recréation des données. Définir une échéance et une procédure de destruction du verrou; ne pas l'éliminer immédiatement.
- Informer le joueur avec précision des données effacées, des exceptions documentées et des limites concernant les appareils, journaux et sauvegardes. Définir le canal de suivi avant la désactivation du compte.

## 5. Mise en service

1. Approuver les durées de conservation et le responsable du traitement.
2. Tester le rendu réel des vues privées, les écritures indirectes et les transactions concurrentes.
3. Mettre en place la file bornée, le contrôle des erreurs, les alertes et la procédure de reprise.
4. Tester le parcours de demande, la révision et la finalisation dans les émulateurs, puis sur un environnement de recette distinct.
5. Déployer les protections Firestore et serveur avant toute activation de la demande de suppression.
6. Vérifier le fonctionnement en production sans effacer de compte réel. Activer seulement après décision explicite.

Aucun effacement Auth ni activation de la suppression des comptes n'est effectué par ce document.
