# holiday-banner Specification

## Purpose
How an admin sets the holiday banner from its card, and how the station keeps it and hands it to the scene, which shows it at the top right.

## Requirements

### Requirement: A bad banner is refused whole, in plain Spanish
The radio SHALL refuse a `holidayBanner` with a text that holds a link, an artist's name or a promotion, a text over 40 characters, more than 5 texts, a color outside the four or a last day before the first, and, with the banner on, one with no text or with a day missing. It SHALL answer 400 saying what is wrong in Spanish, and SHALL change nothing.

#### Scenario: A text of 41 characters
- **WHEN** an admin saves a banner whose second text has 41 characters
- **THEN** the answer is 400, "Cartel de fiesta: el texto 2 tiene 41 caracteres, el máximo es 40", and the settings stay as they were
- **TEST** tests/holiday-banner-settings.test.mts::C6: each bad banner answers 400 saying what is wrong in Spanish, and nothing changes

### Requirement: The banner is off until an admin turns it on
The radio SHALL load settings saved before the banner as they are, with the banner off. A saved banner that is no longer valid SHALL go back to off without losing any other setting.

#### Scenario: Settings from before the banner
- **WHEN** the radio starts over settings with no `holidayBanner`
- **THEN** every other setting is as it was and the banner is off
- **TEST** tests/holiday-banner-settings.test.mts::C7: settings saved before the banner load as they are, with it off and nothing at the top right

### Requirement: Every scene gets the whole banner
The controller SHALL send the whole banner, on or off, to each scene that connects and to every scene when it changes, and SHALL NOT send it when another setting changes.

#### Scenario: A scene that lost its connection
- **WHEN** the banner is on and a scene connects again
- **THEN** it gets the same texts, color and days
- **TEST** tests/holiday-banner-settings.test.mts::C8: a scene that connects again gets the whole banner again, and each change once

### Requirement: An admin sets the banner from its card and takes the last save back
The control center SHALL let an admin turn the banner on or off, write its texts one per line, pick its color and its first and last day and save them from the card "Cartel de fiesta" in Administración > Al aire. Connected scenes SHALL show a saved banner without reloading, and "Deshacer" SHALL save back what the banner was before that save.

#### Scenario: Two texts saved and undone
- **WHEN** an admin turns the banner on, writes two texts, picks a color and days that include today, saves, and then presses "Deshacer"
- **THEN** the scene shows both texts in that color without reloading, and then the banner is what it was on the scene, in the card and in the settings
- **TEST** e2e/holiday-banner.spec.ts::#692 C5: Cartel de fiesta puts two texts on the scene in their color with no reload, and Deshacer takes it back to what it was

#### Scenario: A refused save
- **WHEN** the radio refuses the banner an admin saves
- **THEN** the page shows the radio's own sentence and the card keeps what the admin wrote, unsaved
- **TEST** tests/simulator-holiday-banner.test.js::a refusal shows the server's sentence and keeps the draft

### Requirement: The card says what the saved banner does now
The card SHALL say whether the saved banner is off, has not started, is on the screen or is over, with the day it starts or ends, by the day in Argentina and never from unsaved changes. It SHALL follow a change of day within a minute, without a reload.

#### Scenario: The days around the banner's own
- **WHEN** a banner from January 1 to January 3, 2027 is saved and the card shows at each limit of those days in Argentina
- **THEN** it says the banner is on the screen exactly when the scene shows it
- **TEST** tests/simulator-holiday-banner.test.js::the line says what the saved banner does now, as the scene's own rule decides, both limits included

#### Scenario: Midnight with the page open
- **WHEN** the banner's first day begins in Argentina with the page open
- **THEN** within a minute the line says it is on the screen
- **TEST** tests/simulator-holiday-banner.test.js::the line changes by itself within a minute of Argentina's midnight, and with each settings push
