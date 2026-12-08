import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { postgresUrl } from "./database-url.js"

describe("postgresUrl", () => {
  it("reads FILEVORA_DATABASE_URL before DATABASE_URL", () => {
    const url = postgresUrl({
      FILEVORA_DATABASE_URL:
        "postgresql://dashboardy:dashboardy@postgres:5432/dashboardy",
      DATABASE_URL: "postgresql://other:other@postgres:5432/other",
    })
    assert.equal(url, "postgresql://dashboardy:dashboardy@postgres:5432/dashboardy")
  })

  it("accepts a postgres:// URL", () => {
    const url = "postgres://dashboardy:dashboardy@postgres:5432/dashboardy"
    assert.equal(postgresUrl({ DATABASE_URL: url }), url)
  })

  it("rejects a missing URL", () => {
    assert.throws(() => postgresUrl({}), /required/)
  })

  it("rejects mysql and sqlite", () => {
    assert.throws(
      () =>
        postgresUrl({
          DATABASE_URL: "mysql://dashboardy:dashboardy@mysql:3306/dashboardy",
        }),
      /postgresql/,
    )
    assert.throws(
      () => postgresUrl({ FILEVORA_DATABASE_URL: "sqlite://./file.sqlite" }),
      /postgresql/,
    )
    assert.throws(() => postgresUrl({ DATABASE_URL: "./file.sqlite" }), /postgresql/)
  })
})
