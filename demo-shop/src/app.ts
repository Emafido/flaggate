import express from "express";
import { postCheckout } from "./routes/checkout";
import { postRefund } from "./routes/refund";
import { getSearch, getSuggestions } from "./routes/search";

const app = express();
app.use(express.json());

app.post("/checkout", postCheckout);
app.post("/orders/:orderId/refund", postRefund);
app.get("/search", getSearch);
app.get("/search/suggest", getSuggestions);

app.listen(3000);
