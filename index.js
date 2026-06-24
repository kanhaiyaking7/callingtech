

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }, // Allow all origins (for dev)
});

// ----- State -----
// waitingUser: socket of the person waiting for a partner
let waitingUser = null;

// rooms: Map<roomId, [socketId1, socketId2]>
const rooms = new Map();

// ===================== Socket Events =====================
io.on("connection", (socket) => {
  console.log("✅ User connected:", socket.id);

  // ---------- 1. Find a random partner ----------
  socket.on("find_partner", () => {
    console.log(`🔍 ${socket.id} is looking for a partner...`);

    if (waitingUser && waitingUser.id !== socket.id) {
      // Someone is waiting — match them!
      const partner = waitingUser;
      waitingUser = null;

      // Create a unique room ID
      const roomId = `room_${partner.id}_${socket.id}`;
      rooms.set(roomId, [partner.id, socket.id]);

      // Join both sockets to the room
      partner.join(roomId);
      socket.join(roomId);

      // Tell the FIRST user (partner) to create the WebRTC offer
      partner.emit("matched", { roomId, role: "caller" });

      // Tell the SECOND user (socket) to wait for the offer
      socket.emit("matched", { roomId, role: "receiver" });

      console.log(`🤝 Matched: ${partner.id} <-> ${socket.id} in ${roomId}`);
    } else {
      // No one waiting — this user waits
      waitingUser = socket;
      socket.emit("waiting");
      console.log(`⏳ ${socket.id} is waiting...`);
    }
  });

  // ---------- 2. WebRTC Signaling: forward offer ----------
  socket.on("offer", ({ roomId, offer }) => {
    // Send offer to the other person in the room
    socket.to(roomId).emit("offer", { offer });
    console.log(`📨 Offer sent in room ${roomId}`);
  });

  // ---------- 3. WebRTC Signaling: forward answer ----------
  socket.on("answer", ({ roomId, answer }) => {
    socket.to(roomId).emit("answer", { answer });
    console.log(`📨 Answer sent in room ${roomId}`);
  });

  // ---------- 4. WebRTC Signaling: forward ICE candidates ----------
  socket.on("ice_candidate", ({ roomId, candidate }) => {
    socket.to(roomId).emit("ice_candidate", { candidate });
  });

  // ---------- 5. User skips / ends the call ----------
  socket.on("skip", ({ roomId }) => {
    handleDisconnect(socket, roomId);
    socket.emit("skipped"); // confirm to caller
  });

  // ---------- 6. Handle disconnection ----------
  socket.on("disconnect", () => {
    console.log("❌ User disconnected:", socket.id);

    // Remove from waiting queue if they were waiting
    if (waitingUser && waitingUser.id === socket.id) {
      waitingUser = null;
      console.log("🗑️  Removed from waiting queue");
    }

    // Notify partner if they were in a room
    for (const [roomId, members] of rooms.entries()) {
      if (members.includes(socket.id)) {
        socket.to(roomId).emit("partner_left");
        rooms.delete(roomId);
        console.log(`🚪 Room ${roomId} closed`);
        break;
      }
    }
  });
});

// Helper: cleanly end a room
function handleDisconnect(socket, roomId) {
  if (roomId && rooms.has(roomId)) {
    socket.to(roomId).emit("partner_left");
    rooms.delete(roomId);
    socket.leave(roomId);
    console.log(`🚪 Room ${roomId} ended`);
  }
}

// ===================== Start Server =====================
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 Signaling server running on port ${PORT}`);
});