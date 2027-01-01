import { describe, it, expect } from "vitest";

import { productionRisk } from "./production";
describe("production SQL warnings", () => {
  it.each([
    ["SELECT 'DROP TABLE x', \"DELETE\" /* UPDATE */", undefined],
    ["UPDATE users SET active=false WHERE id=1", "write"],
    ["DELETE FROM users WHERE id=2; UPDATE users SET active=false", "unfiltered"],
    ["UPDATE users SET n=(SELECT count(*) FROM x WHERE id=1)", "unfiltered"],
    ["WITH x AS (DELETE FROM users RETURNING id) SELECT * FROM x WHERE id>1", "unfiltered"],
    ["DELETE FROM users -- WHERE id=1", "unfiltered"],
    ["INSERT INTO users VALUES (1); TRUNCATE TABLE x", "destructive"],
    ["DROP TABLE x", "destructive"],
  ])("%s", (sql, risk) => expect(productionRisk(sql)).toBe(risk));
});
