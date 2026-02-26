# modu-agent

MODU Agent is the backend orchestrator that creates and manages cloud Expo development sessions.

It allows users to:

- Create new Expo development sessions
- Receive Expo Go URLs instantly
- View session logs
- Later: send prompts to generate and modify code using AI

## Endpoints

POST /sessions
Create a new development session

GET /sessions/:id/logs
Fetch logs for a session

## Tech Stack

- Node.js
- Express
- Expo CLI
- Cloud VM (DigitalOcean)

## Usage

```bash
node server.js
