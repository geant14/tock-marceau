# Politique de confidentialité — Tock Marceau

> **Projet de politique, version de travail du 14 décembre 2026.** Ce texte n'est pas encore la politique officielle du jeu. Les éléments à confirmer figurent à la fin. Ne pas publier comme politique définitive avant validation.

## 1. Qui sommes-nous?

Tock Marceau est un jeu de société numérique permettant de jouer en local ou en ligne. Le responsable de la protection des renseignements personnels est le contact pour toute question, demande d'accès, de correction, de retrait du consentement ou de suppression.

Exploitant : Jean-David Marceau, à titre personnel. Tock Marceau demeure un projet personnel pour le moment, sans implication officielle de Humble Bros (décision confirmée le 14 décembre 2026).

Responsable désigné dans ce projet de politique : Jean-David Marceau, exploitant du jeu à titre personnel.

Courriel de contact : jeandavidmarceau@gmail.com

## 2. Quels renseignements utilisons-nous, et pourquoi?

| Mode ou fonction | Renseignements | Utilité |
| --- | --- | --- |
| Jeu local | Noms facultatifs, préférences, sauvegarde, progression du tutoriel et résultats | Jouer et retrouver sa progression sur le même appareil |
| Jeu en ligne comme invité | Identifiant technique Firebase, pseudo, place, présence et activité dans le salon | Identifier le joueur, synchroniser la partie, retrouver sa place et gérer les relais IA |
| Compte permanent | Identifiant de compte, adresse courriel selon le mode de connexion, informations de connexion fournies par le fournisseur, pseudo et avatar | Se connecter, personnaliser son profil et retrouver ses parties sur plusieurs appareils |
| Parties et statistiques | Cartes et billes, coups, résultats, temps de jeu, noms affichés, aide au partenaire, données de présence et relais IA | Appliquer les règles, calculer les statistiques et assurer la continuité du jeu |
| Fonctions sociales | Codes d'amis, liens entre comptes, invitations, présence, réactions prédéfinies, blocages | Jouer ensemble et gérer les interactions |
| Sécurité et modération | Signalements, motifs, réactions pertinentes, identifiants techniques, décisions de modération, journaux techniques | Prévenir les abus, traiter les signalements, protéger le service et diagnostiquer les erreurs |

Le jeu utilise les renseignements nécessaires à ses fonctions. Évite de choisir un pseudo qui révèle ton nom complet, ton adresse, ton école ou ton numéro de téléphone. Ne transmets jamais ton mot de passe ou ton code de transfert à une personne non autorisée.

La connexion par courriel est gérée par Firebase Authentication. Les connexions Google et Apple passent par les fournisseurs correspondants. Le code du jeu ne conserve pas le mot de passe dans les documents de partie Firestore.

## 3. Jeu local et stockage sur ton appareil

Le jeu local ne nécessite pas de compte. Le navigateur conserve notamment les préférences, la sauvegarde, le tutoriel et certaines statistiques. Lorsqu'un compte permanent est utilisé, des résultats locaux associés au compte peuvent être synchronisés sur le serveur. Le navigateur conserve aussi les informations nécessaires à la reprise de session, à la reprise d'un salon et au suivi des notifications.

Effacer les données du site dans ton navigateur peut effacer tes sauvegardes locales ou te faire perdre l'accès à une session invitée. Cela ne supprime pas automatiquement les renseignements enregistrés sur les serveurs.

## 4. Qui peut voir les renseignements?

Les autres joueurs du même salon voient les pseudos et avatars affichés, les coups publics, les billes, les résultats du salon, les réactions, les indications de présence et les relais IA nécessaires au jeu. Les cartes adverses et la pioche ne sont pas visibles dans leurs données de jeu. Les amis et destinataires d'invitations peuvent voir les informations nécessaires aux fonctions sociales.

L'exploitant et les personnes autorisées peuvent accéder aux données nécessaires au fonctionnement, à l'assistance, à la sécurité et à la modération.

Le site utilise GitHub Pages pour l'hébergement et Google Firebase / Google Cloud pour l'authentification, la base de données, les fonctions serveur et les journaux. Ces prestataires traitent aussi des renseignements techniques nécessaires à la fourniture de leurs services, notamment les données de connexion. Le fournisseur choisi pour la connexion peut traiter les renseignements suivant ses propres conditions.

Les fonctions de jeu sont déployées dans la région de Montréal. Certains services ou traitements de fournisseurs peuvent néanmoins être situés hors Québec. La localisation exacte de la base, les conditions de transfert et l'évaluation des facteurs relatifs à la vie privée doivent être documentées avant le lancement public.

Informations des prestataires :
- https://firebase.google.com/support/privacy
- https://policies.google.com/privacy
- https://www.apple.com/legal/privacy/fr-ca/
- https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement

## 5. Conservation et suppression

Les salons jamais commencés peuvent être supprimés automatiquement après 48 heures sans activité enregistrée, sous réserve des vérifications de sécurité et des limites de traitement quotidiennes.

Les parties commencées, terminées et fermées ne font pas encore l'objet de ce nettoyage automatique. Le calendrier opérationnel approuvé le 14 décembre 2026 prévoit la conservation du profil, des amis et des statistiques personnelles jusqu'à la suppression du compte, celle des parties terminées pendant 30 jours et une révision des parties abandonnées ou inactives après 30 jours. Les signalements non résolus sont conservés jusqu'à leur résolution; les signalements résolus doivent être détruits après 90 jours, sauf nécessité justifiée. Ces durées ne sont pas encore toutes appliquées automatiquement. Les modalités de destruction, les historiques partagés, les journaux, les sauvegardes et les exceptions restent à valider avant publication.

La déconnexion, l'abandon d'une partie ou l'effacement des données du navigateur ne constituent pas une suppression complète du compte.

## 6. Protection des renseignements et interactions

Le serveur valide les actions de jeu. Des vues de partie distinctes limitent les données accessibles à chaque participant. Les comptes permanents disposent de fonctions de blocage et de signalement; les messages de jeu sont limités à des réactions prédéfinies.

Les règles Firestore déployées refusent également l'accès direct aux vues privées lorsqu'un verrou de suppression existe. Le serveur applique des protections complémentaires. La procédure automatique de suppression de compte n'est pas activée. Ces mesures réduisent les risques mais ne garantissent pas une sécurité absolue. Ne partage pas publiquement tes codes privés de salon ou de transfert.

## 7. Jeunes joueurs

Le jeu est conçu pour être accessible aux familles. Avant une ouverture publique, il faut mettre en place un parcours adapté aux jeunes joueurs.

Décision pour le lancement initial : réserver les fonctions en ligne aux personnes de 14 ans ou plus, y compris en mode invité. Le jeu local et le tutoriel restent accessibles à tous les âges sans compte. Un accès en ligne pour les moins de 14 ans nécessiterait un mécanisme approprié de consentement parental. L'interface demande une autodéclaration avant l'authentification, sans date de naissance; elle conserve seulement la confirmation pour la session du navigateur. Ce mécanisme ne vérifie pas indépendamment l'âge. Le serveur exige une confirmation explicite dans les requêtes ordinaires du jeu, sans créer de dossier d'âge. Cette protection est déployée; le test multijoueur en production a réussi après sa mise en service. Les vues Firestore déjà autorisées et l'authentification directe ne constituent pas une vérification de l'âge.

## 8. Tes droits et tes demandes

Tu peux demander l'accès aux renseignements personnels te concernant, leur correction et, lorsque les conditions légales sont réunies, leur portabilité, le retrait de ton consentement ou leur suppression. Certaines données peuvent devoir être conservées pour des raisons légales ou de sécurité. Une vérification proportionnée de ton identité pourra être nécessaire.

La demande doit pouvoir être adressée au responsable indiqué à la section 1. Une réponse sera donnée selon les délais prévus par la loi applicable. Tu peux également t'adresser à la Commission d'accès à l'information du Québec : https://www.cai.gouv.qc.ca/.

## 9. Modifications

La date de mise à jour de la politique officielle sera indiquée et les changements importants seront communiqués aux joueurs par un moyen approprié.

---

## Validation interne avant publication

- Exploitation à titre personnel et coordonnées du responsable confirmées le 14 décembre 2026. Réévaluer la politique si l'exploitant change; faire valider les obligations applicables avant publication.
- Documenter les fournisseurs, les emplacements réels des données, les traitements hors Québec et l'évaluation des facteurs relatifs à la vie privée.
- Vérifier les paramètres réels de Firebase et GitHub, la présence éventuelle d'outils de mesure et l'absence de publicité ou de suivi non nécessaire avant toute affirmation en ce sens.
- Six durées de conservation approuvées le 14 décembre 2026 (voir account-retention-review.fr.md). Finaliser les modalités, les exceptions, les règles de destruction, la conservation des journaux et sauvegardes et les autres catégories; vérifier leur application réelle.
- Mettre en place un processus d'accès, de rectification, de portabilité et de suppression complète de compte; inclure les données des invités et les références dans les salons, statistiques, relations et signalements, avec les exceptions justifiées.
- Valider le parcours 14 ans et plus, y compris les invités, invitations directes et sessions existantes. L'autodéclaration, même contrôlée côté serveur, n'est pas une preuve d'âge. Vérifier les accès directs et faire valider les obligations applicables avant le lancement public.
- Documenter le traitement des incidents et la procédure de plainte.
- Rendre la politique définitive accessible avant la connexion et depuis l'accueil du jeu; tester également sur téléphone.
- Faire une validation juridique adaptée à la nature de l'exploitant et au territoire d'ouverture.

Références de travail :
- Commission d'accès à l'information, collecte : https://www.cai.gouv.qc.ca/protection-renseignements-personnels/information-entreprises-privees/collecte-renseignements-personnels_entreprises
- Consentement : https://www.cai.gouv.qc.ca/protection-renseignements-personnels/information-entreprises-privees/consentement-personnes-entreprises
- Principaux changements Loi 25 : https://www.cai.gouv.qc.ca/protection-renseignements-personnels/sujets-et-domaines-dinteret/principaux-changements-loi-25

### Notifications push (bêta 0.37.0)
Si tu les actives, ton profil conserve un jeton Firebase, un identifiant aléatoire d'appareil, tes catégories et une échéance de 30 jours (maximum quatre appareils). Les jetons expirés ne sont plus utilisés et sont retirés lors de la prochaine modification des préférences. Firebase Cloud Messaging reçoit le jeton pour livrer des messages génériques sans nom ni code de salon. Désactivation et déconnexion retirent l'autorisation locale; suppression du profil retire ces données serveur. La livraison peut être retardée ou échouer.
