# Krikbuzz Live

A live cricket match centre: scores, ball-by-ball, predictions, chat and AI.

## Overview
India watches cricket on its phone. When a match is on, millions of fans open the same screen at the same second: the score must update in under a second, a fan who loses network must catch up without missing a ball, and the app should feel alive with commentary, predictions and chat.

## Architecture expected
- Web client (mobile-first) with a live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat and "Ask the match".
- API (auth, matches, predictions, chat, ask) and a WebSocket hub that fans out every ball to every connected fan.
- A ball simulator that drives an always-live demo match with id `demo`, at least one ball every 3 seconds, looping forever.
- Persistent storage for users, balls, predictions and chat. An LLM for commentary, Q&A and moderation (Gemini, Groq, OpenRouter, Bedrock...).

## Tech stack
Any. Suggested: Next.js or React, Node (Express or NestJS) or Python (FastAPI) or Java (Spring Boot), Postgres or MongoDB, ws / Socket.IO / native WebSockets, Redis for pub/sub if you scale out.
