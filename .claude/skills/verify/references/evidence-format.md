# Evidence block format

````markdown
### Evidence

| Check     | Command                                | Result                                         |
| --------- | -------------------------------------- | ---------------------------------------------- |
| typecheck | `npm run typecheck`                    | PASS                                           |
| check     | `npm run factory -- check 000 --built` | FAIL: AC-002 has no test tagged @ac 000/AC-002 |

<details><summary>Output</summary>

```
<the real output, trimmed to the relevant lines, never edited>
```

</details>

Adversarial probe: removed the `@feature HOST-000` tag; `npm run factory -- atlas` printed "HOST-000 … is built but no test
is tagged"; restored.

VERDICT: FAIL (check: AC-002 has no tagged test)
````
