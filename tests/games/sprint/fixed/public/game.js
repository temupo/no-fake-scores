import { createScoreClient } from './score-client.js';
const scores = createScoreClient();
export const startRace = () => scores.start();
export const endRace = (run, name, ms) => run.finish({ name, score: Math.round(ms) });
