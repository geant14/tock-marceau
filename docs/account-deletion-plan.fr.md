# Suppression de compte — plan technique

État : conception. Aucun effacement de compte n'est activé par ce document.

## Inventaire

- Authentification : compte, sessions et identités de connexion.
- Profils et codes d'amis : renseignements de profil et associations techniques.
- Fonctions sociales : relations, invitations, présence et blocages, y compris les références inverses dans les documents des autres participants.
- Statistiques : résultats individuels et sous-collections, historiques partagés.
- Modération : signalements, quotas et décisions; définir les exceptions de conservation justifiées.
- Salons : places, hôte, votes, présence, relais IA, transferts, réactions, journaux, historiques et vues individuelles.
- Navigateur : session, préférences, sauvegardes, notifications et résultats locaux.
- Infrastructure : journaux techniques et éventuelles sauvegardes des fournisseurs.

## Contraintes

Les index des parties actives et terminées ne recensent pas tous les anciens participants ni tous les salons fermés. Les historiques partagés peuvent contenir des pseudos sans identifiant stable. Ne jamais effacer les données d'un homonyme sur la seule base d'un pseudo.

La suppression du compte d'authentification ne supprime pas automatiquement les documents de la base. La suppression d'un document parent ne supprime pas ses sous-collections.

## Parcours proposé

1. Informer des conséquences et vérifier l'identité par une authentification récente. Prévoir un accès aux renseignements avant suppression et une procédure alternative en cas de perte d'accès.
2. Créer une tâche interne idempotente, liée au compte authentifié. Empêcher les nouvelles écritures directes et indirectes concernant ce compte et révoquer les sessions.
3. Inventorier les références directes et inverses par scans bornés et paginés. Ne jamais déclarer une suppression réussie après un inventaire incomplet.
4. Traiter les salons par transaction : départ du joueur, succession de l'hôte, retrait des transferts et références identifiantes, republication des vues filtrées. Conserver le mécanisme existant d'approbation du remplacement par l'IA. Ne pas effacer une partie collective uniquement parce qu'un participant supprime son compte.
5. Supprimer les données propres au compte et traiter les références résiduelles, en tenant compte des historiques partagés et des exceptions de conservation documentées.
6. Vérifier l'effacement avant de finaliser la suppression de l'identité de connexion. Prévoir les reprises sur erreur et empêcher la recréation des données.
7. Effacer les données locales liées au compte sur l'appareil utilisé sans supprimer indistinctement la progression des autres joueurs. Informer des limites concernant les autres appareils, journaux et sauvegardes.
8. Confirmer précisément les opérations terminées et les exceptions éventuelles.

## Livraison progressive

- A : audit administratif en lecture seule avec résultats agrégés et sans identifiants dans les journaux.
- B : primitives de suppression et réduction des références identifiantes, testées sur données synthétiques.
- C : verrou serveur, règles d'accès, traitement asynchrone durable et interface de demande.
- D : essais de bout en bout sur comptes jetables dans un environnement isolé.
- E : validation des durées de conservation, des procédures de demande et de la politique définitive.

## Critères de validation

- Impossible de supprimer le compte d'un autre participant.
- Aucune recréation des données lors d'opérations concurrentes.
- Les autres participants peuvent continuer suivant les règles de relais existantes.
- Aucun effacement erroné de données d'un homonyme.
- Reprise sûre après interruption et aucun faux succès.
- Comptes invités et données locales couverts.
- Aucun compte réel supprimé pour effectuer les tests.
