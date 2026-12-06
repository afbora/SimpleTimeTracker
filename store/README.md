# Store listing

Everything the Chrome Web Store listing needs, in one place. Microsoft Edge Add-ons takes the same texts and images. Update these files in the same pull request as a release that changes what the extension does.

| File | Where it goes |
| --- | --- |
| `<lang>/description.txt` | Store listing → Description, with the listing language set to `<lang>` |
| `<lang>/1-tasks.png` … `5-options.png` | Store listing → Screenshots: the `en` set for the general listing, the others for each language |
| `promo-440x280.png` | Store listing → Small promo tile |
| `marquee-1400x560.png` | Store listing → Marquee promo tile |
| `privacy.txt` | Privacy practices: single purpose, permission justifications and data use |

Languages: `en` (the default listing), `tr`, `de`, `fr`, `es`, `it` and `ru`.

- The descriptions are plain text. The store shows `#` and `*` as they are, so headings are written in capital letters.
- The one-line summary under the name comes from `extDescription` in `_locales/<lang>/messages.json`, not from here.
- Screenshots are 1280x800, the marquee 1400x560 and the promo tile 440x280, all PNG without an alpha channel.
- `store/` is not part of the extension package: `scripts/build.mjs` copies only the extension files.
