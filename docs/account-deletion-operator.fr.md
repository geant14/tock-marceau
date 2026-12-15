# Suppression de compte — procédure opérateur

Statut : procédure de travail, non activée. Ne pas utiliser pour effacer un compte réel avant validation du parcours complet, des durées de conservation et des autorisations d'exploitation.

## 1. Réception et suivi

### Réception manuelle pendant la bêta

Responsable désigné : Jean-David Marceau, exploitant à titre personnel. Les demandes sont reçues à jeandavidmarceau@gmail.com, via les liens de l'interface Confidentialité et compte ou directement par courriel. L'interface ne transmet aucun identifiant de compte automatiquement.

1. Accuser réception de la demande, identifier sa nature (accès, correction ou suppression), convenir d'un canal de suivi accessible après une éventuelle désactivation et noter la date de réception dans un registre privé à accès limité.
2. Attribuer une référence administrative non signifiante. Limiter le registre à la référence, la date, la catégorie, l'état de vérification, les décisions et les échéances nécessaires. Ne pas enregistrer de mot de passe, de jeton d'authentification, de code de transfert ni de contenu de partie. Définir la conservation et l'accès au registre avant sa mise en service durable.
3. Vérifier la maîtrise du compte avant tout accès, correction ou effacement. Un courriel, un pseudo, un code d'ami ou un UID communiqué par le demandeur ne constitue pas à lui seul une preuve de maîtrise du compte. Ne jamais demander les identifiants secrets.
4. Si la preuve est insuffisante, maintenir la demande en attente de vérification, sans verrouiller le compte ni divulguer de données. Une session invitée doit être conservée sur son appareil si possible. La perte d'accès nécessite une procédure distincte proportionnée, qui reste à définir; ne pas promettre une suppression à partir d'une simple correspondance de pseudo.
5. Informer le demandeur de l'avancement et des limites. Ne pas annoncer une date d'effacement non confirmée; respecter les échéances applicables et faire valider le processus juridique.

### Raccordement authentifié à réaliser avant activation

Créer une demande non destructive, distincte du verrou de suppression, liée côté serveur à l'UID du jeton Firebase vérifié. Après confirmation explicite dans une session authentifiée et récente, remettre au joueur une référence de demande opaque qu'il peut transmettre au responsable. Cette référence ne doit permettre ni connexion, ni transfert de siège, ni consultation publique des données. Prévoir limitation des demandes, expiration, protection serveur et contrôle de l'identité de l'opérateur. Pour les invités, prévoir une preuve de session adaptée sans exiger de conversion en compte permanent. Une demande vérifiée n'est pas encore une autorisation de lancer le nettoyage. Prévoir une seconde confirmation distincte avant création du verrou irréversible pour le joueur.

Cette interface authentifiée, la file administrative et le registre ne sont pas encore implémentés. Le courriel de bêta est un canal de contact, pas un mécanisme automatique de vérification ou d'effacement. Ne pas créer de verrou à la main à partir d'un courriel.

### Réponse initiale proposée

> Bonjour,
>
> J'ai bien reçu ta demande concernant tes renseignements Tock Marceau. Avant de procéder, je dois vérifier que tu es bien la personne concernée. Ne m'envoie pas de mot de passe ni de code de transfert. Si tu joues comme invité, conserve si possible ta session dans ton navigateur.
>
> Je te confirmerai les étapes de vérification et l'état de ta demande. Pour le moment, ce courriel ne confirme aucun effacement ni blocage de ton compte.
>
> Merci,
> Jean-David — Tock Marceau

### Après vérification et autorisation de mise en service

- Vérifier que la demande provient du compte authentifié, que son périmètre est établi et que la confirmation distincte est présente.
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
- Six durées du document account-retention-review.fr.md ont été approuvées le 14 décembre 2026. Hormis le nettoyage existant des salons jamais commencés, elles ne sont pas encore appliquées automatiquement. Finaliser les exceptions, les modalités de destruction, les journaux, les sauvegardes et la conservation du verrou avant la mise en service.
- Toute exception doit identifier la catégorie, la nécessité, le responsable, l'accès autorisé, l'échéance et la méthode de destruction. Limiter les données de justification; ne pas recopier les renseignements à effacer dans un nouveau journal.
- Ne pas conserver un signalement ouvert sans réexamen. Une conservation justifiée doit être traitée explicitement par le futur mécanisme de finalisation, et non ignorée dans le rapport.

## 4. Conditions de finalisation et limites du module candidat

- Le module candidat account-finalization.js est testé en émulateur et désactivé par défaut. Il ne dispose d'aucune fonction publique ou tâche planifiée. Il requiert une approbation opérateur, un état de révision correspondant et une vérification fraîche de l'identité et des références structurées. L'habilitation opérationnelle de l'exploitant n'est pas encore configurée. Prévoir une procédure distincte si le compte concerné est celui du seul opérateur; ne pas contourner l'interdiction de s'auto-approuver.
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
5. Protections serveur et Firestore déployées le 14 décembre 2026, avant activation de toute demande. Le test multijoueur a réussi après la mise à jour du serveur; revérifier les accès après la mise à jour des règles Firestore. La demande authentifiée, la file de traitement et la finalisation restent non activées.
6. Vérifier le fonctionnement en production sans effacer de compte réel. Activer seulement après décision explicite.

Aucun effacement Auth ni activation de la suppression des comptes n'est effectué par ce document.
