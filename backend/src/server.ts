import dotenv from 'dotenv';
import cors from 'cors';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.ts';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const app = express();
const port = 3000;

app.use(cors({ origin: ['http://localhost:4200', 'http://127.0.0.1:4200'] }));

app.use('/api', createApi());

app.listen(port, 'localhost', (error) => {
  if (error) throw error;
  console.log(`API listening at http://localhost:${port}`);
});
