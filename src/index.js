import express from 'express';
import cors from 'cors';
import routes from './routes/index.js';
import { connectToMongoDB } from './config/db.js';

const app = express();
app.use(cors());
app.use(express.json());

const port = process.env.PORT || 5000;

app.get('/', (req, res) => {
  res.send('Hello World!');
});

app.use('/api', routes);

await connectToMongoDB();

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});
