# holiday-banner Specification

## Purpose
How the station keeps the holiday banner an admin sets and hands it to the scene, which shows it at the top right.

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
