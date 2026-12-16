import { createHash } from 'node:crypto';

// A stable event ID lets offline devices independently erase the same message.
export const eraseId = messageId => createHash('sha256')
  .update(JSON.stringify(['hecue-erase-v1', messageId])).digest('hex');
