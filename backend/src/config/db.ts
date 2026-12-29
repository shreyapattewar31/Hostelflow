import mongoose from "mongoose";
import { env } from "./env";

let connected = false;
let demoMode = false;
let memoryServer: { stop: () => Promise<boolean> } | null = null;

export function isDBConnected(): boolean {
  return connected && mongoose.connection.readyState === 1;
}

export function isDemoMode(): boolean {
  return demoMode && !env.isProduction && isDBConnected();
}

async function startDevDemoDatabase(): Promise<void> {
  if (env.isProduction || env.isTest) return;
  try {
    const { MongoMemoryServer } = await import("mongodb-memory-server");
    const server = await MongoMemoryServer.create({
      instance: { dbName: "hostel_saas_demo" },
    });
    memoryServer = server;
    const uri = server.getUri();
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
    connected = true;
    demoMode = true;
    console.warn("[db] DEMO MODE active — running isolated in-memory MongoDB (development only).");
    const { seedDemoDataIfEmpty } = await import("../seed");
    await seedDemoDataIfEmpty();
  } catch (err) {
    connected = false;
    demoMode = false;
    console.warn(
      "[db] Could not start dev demo MongoDB instance:",
      err instanceof Error ? err.message : ""
    );
  }
}

export async function connectDB(): Promise<void> {
  mongoose.set("strictQuery", true);
  mongoose.set("bufferCommands", false);

  const forceDemo = !env.isProduction && !env.isTest && process.env.DEMO_MODE === "true";
  if (forceDemo) {
    await startDevDemoDatabase();
    return;
  }

  try {
    await mongoose.connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 2000,
      connectTimeoutMS: 2000,
    });
    connected = true;
    demoMode = false;
    console.log("[db] Connected to MongoDB");
  } catch (err) {
    connected = false;
    demoMode = false;
    console.warn(
      "[db] MongoDB not connected — checking dev demo mode.",
      err instanceof Error ? err.message : ""
    );
    if (!env.isProduction && !env.isTest) {
      await startDevDemoDatabase();
    }
  }
}

export async function disconnectDB(): Promise<void> {
  connected = false;
  demoMode = false;
  await mongoose.disconnect().catch(() => undefined);
  if (memoryServer) {
    await memoryServer.stop().catch(() => undefined);
    memoryServer = null;
  }
}
