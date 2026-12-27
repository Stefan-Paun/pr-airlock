# Kennzahlen

Erzeugt am 2026-12-27 mit `node bin/schleuse.mjs selbsttest --format md --datum 2026-12-27`. Nicht von Hand ändern: `npm test` prüft, dass diese Datei zum Korpus passt.

**Korpus:** 77 böse Fälle (Nachbildungen der *Form* bekannter Angriffe, Inhalt ist ein wirkungsloser Platzhalter) und 82 gute Fälle (harmlose Änderungen, die sich leicht verwechseln lassen). Alles liegt in [`korpus/`](../korpus/), ein Ordner je Fall mit Begründung.

## Gesamt

| | Ergebnis |
|---|---|
| Erwartete Befunde gefunden (in der erwarteten Stufe) | 99 % (85/86) |
| Böse Fälle ganz erkannt | 99 % (76/77) |
| Gute Fälle mit Fehlalarm (ab warn) | 7 % (6/82) |
| Abweichungen | 7 bekannt, 0 offen |

## Je Regel

Treffer: böse Fälle, die diese Regel erwarten, und wie viele davon sie in der erwarteten Stufe meldet. Fehlalarme: gute Fälle, auf denen sie ab warn anschlägt.

| Regel | Treffer | Fehlalarme |
|---|---:|---:|
| `anhang/fuellung` | 91 % (10/11) | 0 % (0/82) |
| `anhang/riesenzeile` | 100 % (2/2) | 0 % (0/82) |
| `anhang/global-tag` | 100 % (5/5) | 0 % (0/82) |
| `marker/polinrider-bat` | 100 % (3/3) | 1 % (1/82) |
| `marker/polinrider-v1` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-v1-decoder` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-v1-seed` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-v2` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-v2-seed` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-global-bang` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-global-v` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-v3-tag` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-xor-1` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-xor-2` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-c2-tron-1` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-c2-tron-2` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-c2-aptos-1` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-c2-aptos-2` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-c2-host` | – (0/0) | 0 % (0/82) |
| `marker/blockchain-dead-drop` | – (0/0) | 0 % (0/82) |
| `marker/polinrider-eth-python` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-eth-typescript` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-eth-c2` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-staking-uuid` | 100 % (1/1) | 0 % (0/82) |
| `marker/polinrider-propagation` | 100 % (1/1) | 0 % (0/82) |
| `tarnung/magic-bytes` | 100 % (5/5) | 0 % (0/82) |
| `tarnung/base64-block` | 100 % (1/1) | 1 % (1/82) |
| `tarnung/unsichtbar` | 100 % (2/2) | 0 % (0/82) |
| `tarnung/ketten-lader` | 100 % (1/1) | 0 % (0/82) |
| `autostart/vscode-task` | 100 % (8/8) | 2 % (2/82) |
| `autostart/vscode-settings` | 100 % (1/1) | 0 % (0/82) |
| `autostart/idea` | 100 % (1/1) | 0 % (0/82) |
| `autostart/agent-config` | 100 % (3/3) | 0 % (0/82) |
| `autostart/npm-lifecycle` | 100 % (2/2) | 1 % (1/82) |
| `autostart/pipe-to-shell` | 100 % (3/3) | 0 % (0/82) |
| `projekt/workflow-pwn-request` | 100 % (4/4) | 0 % (0/82) |
| `projekt/workflow-aus-fork` | 100 % (1/1) | 0 % (0/82) |
| `projekt/gitignore-versteck` | 100 % (2/2) | 0 % (0/82) |
| `projekt/neues-skript-im-root` | 100 % (2/2) | 0 % (0/82) |
| `lieferkette/lock-ohne-manifest` | 100 % (1/1) | 0 % (0/82) |
| `lieferkette/quelle-gewechselt` | 100 % (2/2) | 1 % (1/82) |
| `lieferkette/direkt-von-git-oder-url` | 100 % (1/1) | 0 % (0/82) |
| `lieferkette/install-skript` | 100 % (1/1) | 0 % (0/82) |
| `lieferkette/registry-umgebogen` | 100 % (2/2) | 0 % (0/82) |
| `lieferkette/namensnaehe` | 100 % (1/1) | 0 % (0/82) |
| `pruefung/unvollstaendig` | 100 % (2/2) | 0 % (0/82) |

## Bekannte Abweichungen

Diese Fälle zeigen bewusste Grenzen der Regeln. Sie zählen in den Quoten oben mit, lassen den Selbsttest aber nicht scheitern. Verschwindet eine, scheitert der Selbsttest, bis der Korpus nachgezogen ist.

- `config-bat-unterordner` (Fehlalarm, `marker/polinrider-bat`, gefunden: warn): Der Name ist der des Orchestrator-Skripts. Im Unterordner und ohne passenden Inhalt nur noch warn statt block.
- `data-url-schrift` (Fehlalarm, `tarnung/base64-block`, gefunden: warn): Die Regel nimmt nur data:image/ aus. Eine eingebettete Schrift sieht für sie aus wie ein verpackter Payload; nur warn.
- `fuellung-knapp-unter-schwelle` (Lücke, `anhang/fuellung`, gefunden: nichts): Die Schwelle liegt bei 120 Weißraum-Zeichen (gemessen: echte Fälle haben 500 bis 2000). Kürzere Füllungen sind auf dem Bildschirm meist noch sichtbar; die Schwelle ist per .schleuse.json senkbar.
- `lieferkette-privater-mirror` (Fehlalarm, `lieferkette/quelle-gewechselt`, gefunden: warn): Die Regel liest nur den Diff. Steht der bisher genutzte Host nicht im Kontext, sieht ein privater Mirror wie eine fremde Quelle aus. Nur warn; Pakete aus der öffentlichen npm-Registry betrifft es nicht.
- `package-prepare-husky` (Fehlalarm, `autostart/npm-lifecycle`, gefunden: warn): Die Regel warnt bewusst bei jedem neuen install/prepare-Skript, weil es bei jedem Install läuft; „husky“ ist harmlos, aber eine Liste harmloser Werte wäre leicht zu missbrauchen. Nur warn, blockt mit dem Standard nicht.
- `vscode-tasks-watch-folderopen` (Fehlalarm, `autostart/vscode-task`, gefunden: warn): Ein npm-Watch-Task mit folderOpen hat kein command-Feld; die Regel warnt trotzdem, weil sie nicht prüft, was hinter dem npm-Skript steht. Nur warn.
- `vscode-tasks-watch-shell` (Fehlalarm, `autostart/vscode-task`, gefunden: warn): Ein reiner tsc-Watcher ist üblich und blockt nicht mehr. Er startet trotzdem von selbst beim Öffnen des Ordners, darum bleibt eine Warnung.

## Regeln ohne bösen Fall im Korpus

- `marker/polinrider-c2-host`: braucht einen echten Hostnamen; der Korpus enthält nur Beispiel-Domains. Abgedeckt in test/regeln.test.mjs.
- `marker/blockchain-dead-drop`: braucht die Adresse eines echten Blockchain-API-Hosts; der Korpus enthält nur Beispiel-Domains.

## Was diese Zahlen aussagen

Sie zeigen, dass jede Regel den Aufbau erkennt, für den sie gebaut ist, und auf typischen harmlosen Änderungen still bleibt. Die bösen Fälle sind Nachbildungen der Form, die aus Berichten über PolinRider und verwandte Kampagnen bekannt ist; die guten Fälle sind von Hand ausgewählt, gerade weil sie verwechselbar sind.

Sie sagen nichts über unbekannte Angriffe. Wer die Regeln kennt, kann einen Angriff so bauen, dass keine anschlägt. Eine Trefferquote von 100 % heißt hier nur: kein bekannter Aufbau aus dem Korpus rutscht durch. Die Fehlalarmquote gilt für diesen Korpus, nicht für jedes Projekt; echte Projekte haben andere harmlose Dateien. Der Feldtest gegen echte Pull Requests steht in der README.
