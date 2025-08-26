// server.js

const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const cors = require('cors');
const { MongoClient, ServerApiVersion } = require('mongodb');

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT;
const CHAT_ID = 'global_chatroom';

// --- MongoDB Connection ---
// IMPORTANT: You must set this as an Environment Variable in Render
const mongoUri = process.env.MONGO_URI; 
if (!PORT || !mongoUri) {
    throw new Error("Required environment variables PORT and/or MONGO_URI are not set.");
}

const client = new MongoClient(mongoUri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

let messagesCollection;

async function connectToDb() {
    try {
        await client.connect();
        const db = client.db("chatifyApp"); // Database name
        messagesCollection = db.collection("messages"); // Collection name
        console.log("Successfully connected to MongoDB Atlas!");
    } catch (err) {
        console.error("Failed to connect to MongoDB", err);
        process.exit(1); // Exit if we can't connect to the DB
    }
}

connectToDb();

// --- In-memory Store for Active Users ---
const users = {}; 

// --- API Endpoints ---
app.get('/', (req, res) => res.send('Chat server is running!'));

app.get('/api/messages/global_chatroom', async (req, res) => {
    if (!messagesCollection) {
        return res.status(503).send("Database not connected");
    }
    try {
        // Added a limit to fetch only the last 50 messages to prevent overload
        const messages = await messagesCollection.find().sort({ timestamp: -1 }).limit(50).toArray();
        res.json(messages.reverse()); // Reverse to show oldest first
    } catch (err) {
        res.status(500).send("Error fetching messages");
    }
});

app.get('/api/users', (req, res) => {
    const activeUsers = Object.values(users).reduce((acc, user) => {
        acc[user.id] = user;
        return acc;
    }, {});
    res.json(activeUsers);
});

// --- Socket.IO Middleware ---
io.use((socket, next) => {
    const user = socket.handshake.auth.user;
    if (!user || !user.id || !user.name) {
        return next(new Error('Invalid user details'));
    }
    socket.user = user;
    next();
});

// --- Socket.IO Real-time Logic ---
io.on('connection', (socket) => {
  console.log(`User connected: ${socket.user.name} (${socket.id})`);
  users[socket.id] = socket.user;
  socket.broadcast.emit('user joined', socket.user);
  
  const activeUsers = Object.values(users).reduce((acc, u) => { acc[u.id] = u; return acc; }, {});
  socket.emit('active users', activeUsers);

  socket.on('joinRoom', (chatId) => {
    socket.join(chatId);
    console.log(`${socket.user.name} joined room: ${chatId}`);
  });

  socket.on('sendMessage', async (data) => {
    const { chatId, message } = data;
    // Add a server-side timestamp for accurate sorting
    message.timestamp = new Date(); 
    
    try {
        await messagesCollection.insertOne(message);
        socket.to(chatId).emit('newMessage', message);
    } catch (err) {
        console.error("Failed to save message to DB", err);
    }
  });

  socket.on('typing', (data) => {
    socket.to(CHAT_ID).emit('typing', { user: socket.user, isTyping: data.isTyping });
  });

  socket.on('disconnect', () => {
    console.log(`User disconnected: ${socket.user.name} (${socket.id})`);
    const disconnectedUser = users[socket.id];
    delete users[socket.id];
    if (disconnectedUser) {
        io.emit('user left', disconnectedUser.id);
    }
  });
});

// --- START THE SERVER ---
server.listen(PORT, () => {
  console.log(`Server listening on *:${PORT}`);
});
