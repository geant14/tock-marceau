# Conservation et destruction — propositions de travail

État : projet interne à valider par l'exploitant avant ouverture publique. Aucune règle de destruction supplémentaire n'est activée. Les durées ci-dessous sont des propositions opérationnelles, pas des délais imposés par la loi.

## Principes

La Commission d'accès à l'information du Québec distingue la dépersonnalisation de l'anonymisation. Remplacer un nom par un libellé neutre ne rend pas nécessairement les données anonymes. Détruire les renseignements lorsqu'ils ne sont plus nécessaires aux finalités déterminées, sous réserve des obligations légales applicables. Documenter toute nécessité résiduelle, accès autorisés et échéance de destruction. Ne pas qualifier les historiques de données anonymes sans évaluation appropriée.

Source consultée le 14 décembre 2026 : https://www.cai.gouv.qc.ca/protection-renseignements-personnels/information-entreprises-privees/conservation-destruction-renseignements-personnels

## Calendrier proposé — non approuvé

| Catégorie | Proposition | Conditions |
| --- | --- | --- |
| Profil, présence, relations, invitations, code d'ami, statistiques propres | Effacement lors du traitement de la demande | Vérifier les références inverses, sous-collections et reprises |
| Salon jamais commencé | 48 h d'inactivité enregistrée | Règle existante; conserver les limites de traitement |
| Salon terminé ou fermé | 30 jours après fin/fermeture | Nouveau mécanisme à concevoir; vérifier les références et les besoins de recours |
| Partie commencée inactive | Révision après 30 jours sans activité réelle | Ne pas détruire une partie active; définir un mécanisme de fermeture préalable |
| Réactions et historiques de jeu | Limiter au besoin de continuité du jeu et de sécurité | Éviter les pseudos et identifiants dans les nouveaux historiques; traiter les anciens sans rapprochement approximatif |
| Résultats des autres joueurs | Conserver leurs propres mesures utiles tant que leur compte existe et que la fonction reste nécessaire | Remplacer les noms des autres participants par des positions/labels neutres lorsque ces noms ne sont pas nécessaires; vérifier les risques résiduels |
| Signalement ouvert | Jusqu'à résolution, avec révision périodique proposée tous les 30 jours | Ne conserver que les éléments nécessaires; ne pas permettre d'échapper à une enquête en supprimant un compte |
| Signalement résolu | Proposition : destruction après 90 jours, sauf nécessité documentée | Échéance calculée sur résolution; prolongation exceptionnelle motivée et réévaluée |
| Journaux et sauvegardes | Durées minimales compatibles avec les besoins de sécurité et obligations | Vérifier les réglages et capacités réels des fournisseurs |
| Verrou de suppression | Durée minimale permettant d'empêcher la recréation par des sessions obsolètes et de terminer les reprises | Définir la révocation, l'expiration des jetons, le risque de restauration et une destruction contrôlée; ne pas conserver indéfiniment par défaut |

## Traitement technique avant activation

- Garder la révision obligatoire : les indicateurs de revue du moteur ne prouvent pas une destruction complète.
- Ajouter des historiques structurés sans texte libre identifiant, et une stratégie documentée pour les anciens historiques. Ne jamais déduire une identité à partir d'un pseudo seul. Attention : une place peut avoir été transférée entre comptes; retirer tous les messages d'une place peut supprimer des réactions d'un autre joueur.
- Définir une stratégie pour les statistiques des autres joueurs contenant des noms sans UID stable. Une transformation générale des libellés d'adversaires doit préserver leurs résultats, être testée et approuvée avant migration.
- Prévoir une révision des signalements par un responsable autorisé, avec décision motivée, échéance, exceptions légales, réévaluation et destruction vérifiable. Le module actuel signale ces documents sans les effacer.
- Supprimer le document parent de statistiques seulement après contrôle de toutes les sous-collections; ne pas supposer qu'une suppression de parent est récursive.
- Vérifier que toutes les écritures serveur et les accès directs restent protégés pendant la suppression, y compris les sessions déjà ouvertes et les tâches administratives.
- Exécuter une vérification indépendante, avec pagination complète et traitement des données malformées. Un audit structuré vide n'autorise pas à lui seul la suppression de l'identité.
- Ne finaliser l'identité Firebase qu'après révision, décisions de conservation, révocation et essais en environnement isolé. Distinguer les données effacées, les exceptions et les copies locales ou techniques.

## Approbation requise

L'exploitant doit confirmer les finalités, les durées, les exceptions et le responsable de chaque traitement. Une validation juridique adaptée au contexte réel du service demeure nécessaire. Ne pas présenter ce document comme une politique officielle ou une attestation de conformité.
