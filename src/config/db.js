import 'dotenv/config.js';
import { MongoClient } from 'mongodb';

const client = new MongoClient(
  `mongodb+srv://${process.env.DB_USERNAME}:${process.env.DB_PASSWORD}@cluster0.2zg1dp9.mongodb.net/`
);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log('You successfully connected to MongoDB!');

    return client.db('bechedaw_db');
  } catch (error) {
    console.error('MongoDB connection failed:', error);
    throw error;
  }
}