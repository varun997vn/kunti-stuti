# Kunti Stuti practice app

A small web app for learning the Kunti Stuti (Srimad Bhagavatam 1.8.18 to 43) by repetition. It works offline and can be added to a phone's Home Screen.

The verse text and the recitation in `data/` are encrypted (AES-256-GCM, with a key made from the password by PBKDF2-SHA-256, 600,000 rounds). They are decrypted only in the browser of someone who knows the password.

## Publish

Settings > Pages > Deploy from a branch > `main`, folder `/ (root)`.

## Change the password

Needs Node 20 or later:

    node tools/set-password.mjs
    git add data sw.js && git commit -m "Change password" && git push

Older copies in the git history still open with the old password. If the old password leaked, start a new repository instead of pushing to this one.

## Licences

Noto Sans Devanagari: SIL Open Font License, see `fonts/LICENSE.txt`.
