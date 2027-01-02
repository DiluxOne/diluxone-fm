import test from "node:test";
import assert from "node:assert/strict";
import { understand } from "../../controller/understand.ts";
import { visitKind } from "../../controller/interactions.ts";

test("a dog word in the chat never asks for a genre or a vibe, while perreo still asks for reggaetón", () => {
  for (const text of ["mi perro", "qué lindo perro", "hola perrita", "me gustan los perros", "tengo dos perras", "traigo a mi perro Toby"]) {
    assert.equal(understand(text).music, undefined, `"${text}" must not ask for music`);
  }
  for (const text of ["perreo", "poné perreo", "quiero perreo"]) {
    assert.equal(understand(text).music?.genre, "reggaeton", `"${text}" must still ask for reggaetón`);
  }
});

test("asking Estelita to play with another dog, or saying one is brought, is a visit with a dog", () => {
  for (const text of [
    "traigo a mi perro Toby",
    "Estelita, jugá con otro perro",
    "que Estelita juegue con otro perro",
    "Estelita, jugá con otros perros",
    "que juegue con otro perrito",
    "traigo a mi perrito Toby",
  ]) {
    assert.equal(visitKind(text), "play_friend", `"${text}" must be read as a visit with a dog`);
  }
});
