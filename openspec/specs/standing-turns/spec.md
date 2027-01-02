# standing-turns Specification

## Purpose
How the other dogs and the people of the beach change the way they face while they stand, so nobody seems to float round on the sand, and how that is measured. Estelita's own turns are in `estelita-motion`.

## Requirements

### Requirement: The other dogs step when they turn on the spot
While a dog other than Estelita turns on the spot, on its feet, the scene SHALL move its paws only in steps, one diagonal pair at a time, whatever its breed and size: each paw on the ground SHALL stay within 2 cm of its place on the sand until it lifts, and the body SHALL turn only as far as the paws on the ground allow.

#### Scenario: A loose dog turns to Estelita
- **WHEN** a dog standing turns 45°, 90° or 180° on the spot, to either side
- **THEN** no paw on the ground slides, in a turn of 90° or more every paw lifts, and it ends facing her
- **TEST** tests/standing-turns-dogs.test.js::a ${breed} turning ${deg}° on the spot steps round: no paw on the sand slides

#### Scenario: A friend's whole visit
- **WHEN** a friend plays with Estelita and stands or turns on the spot between one thing and the next
- **THEN** none of its paws on the ground slides
- **TEST** tests/standing-turns-dogs.test.js::a friend at play never slides a paw while it stands

### Requirement: The people step when they turn on the spot
While a person turns on the spot, on their feet, the scene SHALL move their feet only in steps, one foot at a time: each foot on the ground SHALL stay within 2 cm of its place until it lifts, and the body SHALL turn only as far as the feet on the ground allow. It SHALL hold for everyone on the beach, grown-ups and children, and for those who fish on the pier.

#### Scenario: Anyone on the beach
- **WHEN** a passer-by, a visitor, a friend's owner, or an adult or a child of a beach group turns 45°, 90° or 180° on the spot, to either side
- **THEN** no foot on the ground slides, one foot is always down, in a turn of 90° or more both feet lift, and they end facing that way
- **TEST** tests/standing-turns-people.test.js::${who} turning on the spot steps round, 45, 90 and 180 degrees to each side: no foot on the ground slides

#### Scenario: Someone who comes to fish on the pier
- **WHEN** they get to their place along the railing and turn to the sea
- **THEN** they turn in steps and no foot on the deck slides
- **TEST** tests/pier-fishing.test.js::got to their place, whoever comes to fish turns to the sea in steps: no foot on the deck slides (#703)

### Requirement: Nobody's feet slide during a visit
From the moment a visitor comes in until they are gone, whenever Estelita or the visitor stands or turns on the spot, no paw and no foot on the ground SHALL move more than 2 cm until it lifts.

#### Scenario: Every kind of visit, on a fast and on a busy machine
- **WHEN** someone greets her, gives her a treat, pets her or plays with her, at 30 or at 12 frames a second
- **THEN** both turn on the spot and nothing of theirs on the ground slides
- **TEST** tests/standing-turns-people.test.js::a whole visit (${kind}): neither her paws nor the visitor's feet slide while they stand

#### Scenario: A greeting in the browser
- **WHEN** a visitor comes to greet her in the scene in development mode
- **THEN** her paws and the visitor's feet, read on every frame, step and never slide
- **TEST** e2e/standing-turns.spec.ts::C5: in a visit neither her paws nor the visitor's feet slide on the sand as they turn to each other

### Requirement: A small turn is made with the head
Once a dog or a person standing faces someone, and while they are within about 20° of the way it faces, the scene SHALL keep its body and its feet still and turn its head to them. Past that it SHALL turn once, all the way. A throw, a kick, a pickup or a crouch gets the very facing it needs.

#### Scenario: A dog follows Estelita with its head
- **WHEN** Estelita is 15° off the way a standing dog faces
- **THEN** its body and its paws stay and its head turns to her
- **TEST** tests/standing-turns-dogs.test.js::a small turn is a look: the dog's paws stay and its head turns

#### Scenario: A visitor follows Estelita with their head
- **WHEN** Estelita is 16° off the way a visitor faces, and then 30°
- **THEN** first only the head turns to her, and then the whole person, all the way
- **TEST** tests/standing-turns-people.test.js::a small turn is a look: a visitor's feet stay and the head follows her

### Requirement: A walk starts and ends from where the feet stand
When a person comes to a stop the scene SHALL leave the feet where they stand on the ground and bring them side by side with a step, and when they walk off it SHALL start from where the feet are, with no foot jumping from one frame to the next.

#### Scenario: Stopping and walking off again
- **WHEN** a person slows to a stop, stands for a while and walks off
- **THEN** no foot jumps, and while they stand their feet are side by side
- **TEST** tests/standing-turns-people.test.js::coming to a stop and walking off, no foot jumps and the feet end side by side

### Requirement: The feet on the sand can be read in development
In development mode the scene SHALL give, for each paw of Estelita and of the other dogs and each foot of the people on the sand, a stable id, its place in meters and whether it is on the ground. In production it SHALL NOT define that reader.

#### Scenario: A development scene and a production one
- **WHEN** the controller's greeting says the mode is development, or production
- **THEN** the reader gives Estelita's paws and everyone's feet in the first, and is not defined in the second
- **TEST** tests/scene-main.test.js::the feet on the sand can be read only after a development hello (#703)
