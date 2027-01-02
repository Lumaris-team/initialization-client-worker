# initialization-client-worker

Installe un compte client, puis reste disponible pour réparer ou mettre à jour `update-client-account`. Il est déployé par `admin-worker` depuis la page **Comptes** de l'administration : il n'y a rien à faire à la main.

Chaque étape est un appel séparé, pour garder à chaque fois les limites complètes de Cloudflare :

1. `/secrets` : crée le Secrets Store et ses secrets ;
2. `/prepare` : crée les workers manquants, vides et fermés, car une liaison vers un worker absent est refusée ;
3. `/updater` : déploie `update-client-account` et lui donne le token du compte ;
4. `/entry` : déploie `admin-client-worker`, qui fait installer la suite.

`/self` met à jour ce worker.

## Sécurité

L'adresse est publique, mais chaque appel demande un jeton de dix minutes, obtenu avec un code à usage unique que `admin-worker` confirme (`src/link.ts`, identique à celui d'`admin-client-worker`). Les mots de passe arrivent déjà hachés.

`src/worker-updater.ts` est une copie de celui d'`update-client-account` : recopier le fichier s'il change.

## Limite à connaître

Transformer le TypeScript demande du temps de calcul. Si une étape échoue avec « exceeded CPU », relancer la même étape : ce qui est déjà fait n'est pas refait.
