# Connect with Zapier, Make, or n8n

An automation tool can send events to Headcount without any code: a form entry, a new ticket, a new lead, or a card charge.

**Tested:** the n8n workflow below, on self-hosted n8n 2.50.20, against a local Headcount. The Zapier and Make steps follow the same request but have **not** been tried.

The tool sees whatever you pass through it, so check its terms before sending customer data.

## The request

In Headcount, open **Connect**, create a token for the tool, and copy it. Then send:

```
POST https://headcount.your-subdomain.workers.dev/api/signals
Authorization: Bearer <your token>
Idempotency-Key: <the event's own id>
Content-Type: application/json

{ "type": "ticket.created", "title": "…", "body": "…", "subject": "…" }
```

| Field | Notes |
| --- | --- |
| `type` | `ticket.created`, `question.received`, `lead.added`, or `charge.created` |
| `title` | Required, up to 240 characters |
| `body` | Up to 4,000 characters |
| `subject` | Who it is about, up to 160 characters |
| `Idempotency-Key` | A repeat with the same key starts nothing |

Headcount hides emails, phone numbers, and card numbers from each tool unless you turned that off when creating its token.

## n8n

1. Import [`examples/n8n-workflow.json`](../examples/n8n-workflow.json).
2. In **Send to Headcount**, set your address, and create a **Header Auth** credential with the name `Authorization` and the value `Bearer <your token>`.
3. The workflow starts from a webhook that expects `id`, `subject`, `message`, and `first_name`. Change the expressions to match your source, or replace the first node with your tool's trigger.
4. Activate it and send one event.

The body is built with `JSON.stringify`, so quotes and line breaks in a ticket do not break the request.

## Zapier and Make

1. Choose a trigger, such as a new ticket or form entry.
2. Add an HTTP request step (**Webhooks by Zapier → Custom Request**, or Make's **HTTP** module). These may need a paid plan.
3. Set the method, address, and headers above. Map the event's ID into `Idempotency-Key`.
4. Send the body as JSON using fields, not as typed text, so that quotes are escaped.

## Check it

The event appears once under **Connect → Latest signals**. A `401` means the token is wrong or removed, and `429` means more than 60 signals arrived in a minute.
