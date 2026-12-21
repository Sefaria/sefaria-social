# Sefaria Social in grayscale

How does the current feed look with Ellie Ohiso’s Sefaria Labs launch artwork (Draft 2) applied to type and color? Open any image at full size to compare the same sample content.

| View         | Current                                 | Draft 2 adaptation                        |
| ------------ | --------------------------------------- | ----------------------------------------- |
| English      | ![English baseline](EnglishCurrent.png) | ![English in grayscale](EnglishDraft.png) |
| Hebrew       | ![Hebrew baseline](HebrewCurrent.png)   | ![Hebrew in grayscale](HebrewDraft.png)   |
| Night        | ![Night baseline](NightCurrent.png)     | ![Night in grayscale](NightDraft.png)     |
| Phone, 390px | ![Phone baseline](MobileCurrent.png)    | ![Phone in grayscale](MobileDraft.png)    |

## How the preview works

The captures use the Social harness at 0cc39c7 with sample API responses and recorded source text. Each pair shows the same mounted feed before and after injecting [preview.css](preview.css). The app never imports this stylesheet. Existing marks, sizes, weights, tracking, controls and layout rules stay in place. Line breaks can shift with font metrics.

Draft 2 supplies the black and white direction. Intermediate grays and the mapping to Social states are preview choices. Compare the active tab, live room, primary action and avatar rings. The rings lose their individual hues, which matters for identifying participants in a room.

For local review, load Adobe Garamond Pro (regular and semibold), Taamey Frank CLM, Roboto (400 and 500) and Heebo Medium under the family names in the stylesheet. Inject the stylesheet after the surface styles on the harness feed. The baseline uses the harness defaults. Font files remain local. Production font hosting and a review of contrast and participant identification would be needed before rollout.
