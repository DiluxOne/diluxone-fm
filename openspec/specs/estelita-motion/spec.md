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

#### Scenario: She turns to look far off on her own
- **WHEN** by herself she stops to look at something far off that is behind her
- **THEN** she turns to it in steps
- **TEST** tests/estelita-pivot.test.js::looking far off on her own she turns to it in steps, as to a visitor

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
