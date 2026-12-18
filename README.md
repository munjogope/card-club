# Card Club

A free browser-based color-matching card game for 2–6 friends on phones and computers.
An original synthesized music loop starts by default when a match begins; each player can turn it off independently. The header links to Kasongo on Mdundo, where the original recording can be played.

## Play locally

1. Install Node.js.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open the local address Vite prints.

## Publish with GitHub Pages

This project is configured for the public repository `card-club`.

1. Sign in to GitHub with GitHub CLI: `gh auth login`.
2. From this folder, run `git init`, then `git add .` and `git commit -m "Create Card Club"`.
3. Create and push the public repository: `gh repo create card-club --public --source . --remote origin --push`.
4. Run `npm run deploy` to publish the built site to the `gh-pages` branch.
5. Enable GitHub Pages for the `gh-pages` branch in the repository settings.

The room host needs to keep the game open while the round is in progress. Players connect directly to each other; the game does not use accounts or save personal messages.
