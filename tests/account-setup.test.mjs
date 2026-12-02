import assert from "node:assert/strict";
import test from "node:test";

for (const directory of ["src", "dist"]) {
  test(`account setup maps the authenticated user's email to billing_email (${directory})`, async () => {
    const { default: endpoint } = await import(
      `../infra/directus/extensions/directus-extension-findelio-account-setup/${directory}/index.js`
    );
    const user = { id: "account-owner", status: "active", role: "company-role", email: "owner@example.com" };
    const writes = [];
    const trx = (collection) => {
      let fields;
      const rows = {
        directus_users: [user],
        directus_roles: [{ name: "Firmenkonto" }],
        organization_members: [],
        organizations: [],
      }[collection];
      assert.ok(rows, `Unexpected collection: ${collection}`);
      const query = {
        select(...selected) { fields = selected; return query; },
        where(key, value) {
          if (collection === "directus_users") assert.deepEqual([key, value], ["id", user.id]);
          return query;
        },
        forUpdate() { return query; },
        first: async () => rows[0] && Object.fromEntries(fields.map((field) => [field, rows[0][field]])),
        then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
      };
      return query;
    };
    trx.raw = async () => {};
    let handler;
    endpoint.handler({ post(path, callback) { assert.equal(path, "/"); handler = callback; } }, {
      database: { transaction: (callback) => callback(trx) },
      env: {},
      getSchema: async () => ({}),
      logger: { error(error) { throw error; } },
      services: { ItemsService: class {
        constructor(collection) { this.collection = collection; }
        async createOne(data) { writes.push({ collection: this.collection, data }); }
      } },
    });
    const response = {
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };

    await handler({
      accountability: { user: user.id },
      body: { name: "Test Company", email: "other@example.com", billing_email: "other@example.com" },
    }, response);

    assert.equal(response.statusCode, 201);
    const organization = writes.find(({ collection }) => collection === "organizations").data;
    assert.equal(organization.billing_email, user.email);
    assert.equal(organization.name, "Test Company");
    const membership = writes.find(({ collection }) => collection === "organization_members").data;
    assert.equal(membership.organization, organization.id);
    assert.equal(membership.user, user.id);
    assert.equal(membership.role, "owner");
  });
}
