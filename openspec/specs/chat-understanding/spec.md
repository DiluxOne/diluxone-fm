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

#### Scenario: Several little dogs
- **WHEN** a viewer writes "que juegue con otros perritos"
- **THEN** the message passes the filter and starts a `play_friend` visit, with no call to Claude and no vote
- **TEST** tests/estelita-line.test.mts::C4 (#697): asking her to play with "otros perritos" passes the filter and starts a play_friend visit within 5 s, with no call to Claude and no vote

### Requirement: A message about breeding dogs is dropped
The filter SHALL drop as `sexual` a message that uses "perritos" about breeding, also when the same message asks her to play with "otros perritos": only the phrase "con otros perritos" after an order to play is let through.

#### Scenario: Breeding, alone or next to the request to play
- **WHEN** a viewer writes "que la crucen para tener perritos" or "que juegue con otros perritos y tenga perritos"
- **THEN** the message is dropped as `sexual`
- **TEST** tests/interactions.test.mts::C5 (#697): messages about breeding with "perritos" are still dropped, next to the phrase that asks to play too

### Requirement: The radio suggests only what it reads and grants
The factory tips, the factory "how to take part" lines, the template replies to what can be asked, the prompt's example answer and the public page SHALL NOT offer a change of speed, of the hour or of the sky. The tips, the lines and the replies SHALL offer asking Estelita to play with the ball, to run and to play with another dog, in words the radio reads as that request.

#### Scenario: The factory tips and lines
- **WHEN** the factory tips and "how to take part" lines are listed
- **THEN** none asks for a speed, an hour or a sky
- **TEST** tests/suggestions.test.mts::C1 (#697): no factory tip or how-to line offers a change of speed, of the hour or of the sky

#### Scenario: A suggested phrase written in the chat
- **WHEN** a viewer writes the phrase a tip or a line gives for playing with another dog
- **THEN** a `play_friend` visit starts
- **TEST** tests/suggestions.test.mts::C2 (#697): the factory tips and the how-to lines ask Estelita to play with the ball, to run and to play with another dog, in words the radio reads as that

#### Scenario: The bot's prompt and the public page
- **WHEN** what they suggest asking for is read
- **THEN** neither offers "más rápido" or "más lento"
- **TEST** tests/suggestions.test.mts::C3 (#697): what the bot's prompt and the public page suggest asking for holds no change of speed
