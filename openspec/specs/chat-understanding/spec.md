# chat-understanding Specification

## Purpose
How the radio reads, in code and with no call to Claude, what a chat message asks for.

## Requirements

### Requirement: Talking about a dog asks for no music
The classifier SHALL never take "perro", "perra", "perrito", "perrita", their plurals or "tengo" for a typo of a music word, and SHALL keep reading "perreo", "tango" and their real typos as requests for their genre.

#### Scenario: A dog word, or tengo, in a message
- **WHEN** a viewer writes "la perrita" or "tengo un perro"
- **THEN** the message asks for no genre and no vibe
- **TEST** tests/understand.test.mts::C1 (#689): a dog word or tengo asks for no music, and perreo, tango and their typos still do

#### Scenario: A real typo of a music word
- **WHEN** a viewer writes "pereo"
- **THEN** the message asks for reggaetón
- **TEST** tests/understand.test.mts::C1 (#689): a dog word or tengo asks for no music, and perreo, tango and their typos still do

### Requirement: Asking her to play with another dog is a visit with a dog
The radio SHALL read a request with another dog, one or several, as a `play_friend` visit when it carries a wish, names Estelita, or orders her to play; "otro perreo" SHALL NOT count as another dog.

#### Scenario: An order to play with another dog, with no wish and without her name
- **WHEN** a viewer writes "que juegue con otro perrito"
- **THEN** the message is a `play_friend` visit
- **TEST** tests/interactions.test.mts::bringing a dog friend: recognized, its own short line, never a group or a crowd

#### Scenario: Another dog only mentioned
- **WHEN** a viewer writes "vi otro perro en la playa"
- **THEN** the message is no visit
- **TEST** tests/interactions.test.mts::bringing a dog friend: recognized, its own short line, never a group or a crowd
