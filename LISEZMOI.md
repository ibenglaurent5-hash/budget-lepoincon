# Budget Mission

Web app installable sur iPhone pour gérer le budget de ses missions :
missions avec budget, saisie des dépenses par catégorie, photo des justificatifs,
note de frais en PDF / Excel (CSV), sauvegarde et restauration.

Les données restent **uniquement sur le téléphone** (IndexedDB). Pense à faire
une sauvegarde régulière (Réglages › Sauvegarder → Fichiers / iCloud Drive).

## Tester sur le PC

```powershell
python -m http.server 8765 --directory budget-mission
```

Puis ouvrir http://localhost:8765

## Installer sur l'iPhone

1. Mettre le dossier `budget-mission` en ligne sur un hébergement HTTPS
   (GitHub Pages, Netlify…) — l'iPhone a besoin d'une adresse https.
2. Ouvrir l'adresse dans **Safari** sur l'iPhone.
3. Bouton **Partager** › **Sur l'écran d'accueil** › **Ajouter**.
4. Lancer l'app depuis son icône : plein écran, fonctionne hors ligne.

## Mettre à jour l'app

Après modification des fichiers, changer `VERSION` dans `sw.js`
puis remettre les fichiers en ligne.
