// Run one ingestion pass from the command line: `npm run ingest`.
// Useful for backfilling right after deploying, or for local testing with fixtures.
import { runIngestion } from "../src/lib/ingest/run";
import { sql } from "../src/lib/db";

const trigger = process.argv[2] ?? "manual";
runIngestion(trigger)
  .then(async (r) => {
    console.log(JSON.stringify(r, null, 2));
    await sql.end();
  })
  .catch(async (e) => {
    console.error(e);
    await sql.end();
    process.exit(1);
  });
