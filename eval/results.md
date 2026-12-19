# Review quality, 2026-12-19

Model: anthropic/claude-sonnet-5.5. Made by `npm run eval -- --save`, see [contracts.js](contracts.js).

| Contract | Traps found | High / medium / low findings | Seconds | Cents |
| --- | --- | --- | --- | --- |
| employment-ru | 6 of 6 | 6 / 1 / 0 | 19 | 2.4 |
| loan-ru | 6 of 6 | 5 / 3 / 0 | 26 | 3.2 |
| freelance-ru | 5 of 5 | 5 / 1 / 1 | 18 | 2.7 |
| rental-kk | 5 of 5 | 5 / 1 / 1 | 24 | 2.7 |
| employment-kk | 5 of 5 | 5 / 1 / 1 | 20 | 2.5 |
| course-en | 6 of 6 | 5 / 3 / 1 | 15 | 2.5 |
| fair-rental-ru | fair contract | 0 / 0 / 2 | 8 | 1.3 |
| fair-employment-en | fair contract | 0 / 0 / 2 | 6 | 0.6 |

Found 33 of 33 traps. Cost 17.8 cents. Findings dropped for an invented quote: 0.
