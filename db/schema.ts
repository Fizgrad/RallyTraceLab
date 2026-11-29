import { integer, sqliteTable, text, index } from "drizzle-orm/sqlite-core";

export const pairRooms = sqliteTable("pair_rooms", {
  room: text("room").primaryKey(),
  host: text("host").notNull(),
  client: text("client"),
  offer: text("offer").notNull(),
  answer: text("answer"),
  expires: integer("expires").notNull(),
}, table => [index("pair_expiry").on(table.expires)]);
