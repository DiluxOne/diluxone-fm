# estelita-motion Specification

## Purpose
How Estelita's body moves on the sand in the scene, so she reads as a dog with her weight on her paws.

## Requirements

### Requirement: Estelita steps when she turns on the spot
While Estelita turns on the spot, on her feet and all but stopped, the scene SHALL keep each of her paws where it stands on the sand and SHALL move them only in steps: one diagonal pair at a time lifts, swings for a fraction of a second and lands where it stands for the way she faces, with her four paws on the sand for a beat before the other pair goes. The last steps SHALL leave her in her standing pose.

#### Scenario: She turns to face a visitor
- **WHEN** a visitor she faces is 90° to one side, 90° to the other or behind her
- **THEN** she turns to face them and no paw keeps moving along the sand for longer than a step
- **TEST** e2e/repro/issue-703.spec.ts::when Estelita turns on the spot to face a visitor, no paw on the sand slides along it (#703)

#### Scenario: Small and large turns, either way
- **WHEN** she turns 30°, 90°, -90° or 180° on the spot
- **THEN** never more than one diagonal pair moves at once, her four paws are down between one pair's step and the other's, and at the end each paw is in its standing place
- **TEST** tests/estelita-pivot.test.js::turning ${deg}° on the spot she steps: no paw slides, one pair at a time, and she ends standing

#### Scenario: Each paw measured on the sand
- **WHEN** she turns 45°, 90° or 180° on the spot to face someone, to either side
- **THEN** each paw on the ground stays within 2 cm of its place until it lifts, and in a turn of 90° or more every paw lifts
- **TEST** tests/standing-turns-estelita.test.js::turning ${deg}° to face someone, no paw on the sand slides and she ends facing them

#### Scenario: She turns to look far off on her own
- **WHEN** by herself she stops to look at something far off that is behind her
- **THEN** she turns to it in steps
- **TEST** tests/estelita-pivot.test.js::looking far off on her own she turns to it in steps, as to a visitor

### Requirement: Estelita turns to her way before she walks
When Estelita is standing and her way is more than about 35° off the way she faces, the scene SHALL turn her to it on the spot, in steps, and only then make her walk. While she turns, each paw on the ground SHALL stay within 2 cm of its place on the sand until it lifts.

#### Scenario: She has to go to one side or behind her
- **WHEN** she stands and has to walk to a place 45°, 90° or 180° off, to either side
- **THEN** she turns first, one diagonal pair of paws at a time and with no paw on the ground sliding, and then walks there
- **TEST** tests/standing-turns-estelita.test.js::her way ${deg}° off, she turns to it in steps before she walks

### Requirement: Estelita turns once to whom she faces and stays
In front of someone who stays where they are, the scene SHALL turn Estelita's body once to face them and then keep it still while they are within about 20° of the way she faces, her head following them. Once they are further off than that she SHALL turn again, all the way.

#### Scenario: Someone shifts their weight in front of her
- **WHEN** she has faced someone who stays in front of her for 20 seconds, moving a few degrees to each side
- **THEN** her body does not turn by more than 10° and her head follows them, and when they go round her she turns to them
- **TEST** tests/standing-turns-estelita.test.js::in front of someone who stays still she turns once to face them, and stays

#### Scenario: A visitor of the beach who stays
- **WHEN** a visitor greets her, gives her a treat or pets her and stays by her for 20 seconds
- **THEN** her body does not turn by more than 10° after she has faced them
- **TEST** tests/standing-turns-estelita.test.js::a visitor who stays 20 seconds by her (${kind}) is faced once

### Requirement: Her paws go from a turn into the next move without a jump
When Estelita leaves a turn on the spot to walk, sit, lie down or bow, or is pushed aside during it, the scene SHALL bring her paws from where they stand to where the next move has them over several frames, never in one.

#### Scenario: A turn cut short by another move
- **WHEN** in the middle of a turn she starts to walk, to sit, to lie down or to bow
- **THEN** no paw jumps from one frame to the next
- **TEST** tests/estelita-pivot.test.js::from a turn into ${name} her paws never jump

#### Scenario: Pushed aside in the middle of a turn
- **WHEN** she is pushed aside while she turns, further than her legs reach
- **THEN** her paws come along without a jump and she ends standing
- **TEST** tests/estelita-pivot.test.js::pushed aside while she turns, further than her legs reach, her paws come along and she ends standing
