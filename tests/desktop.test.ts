import { describe, it, expect } from "vitest";
import { normalizeJiraUrl, tokenPageUrl } from "../desktop/config.mjs";

describe("desktop helper: the Jira address", () => {
  it("adds https, keeps the context path, drops page paths and trailing slashes", () => {
    expect(normalizeJiraUrl(" jira.example.com/jira/ ")).toBe("https://jira.example.com/jira");
    expect(normalizeJiraUrl("https://jira.example.com/jira/secure/Dashboard.jspa?x=1")).toBe("https://jira.example.com/jira");
    expect(normalizeJiraUrl("https://jira.example.com/browse/ABC-1")).toBe("https://jira.example.com");
  });

  it("refuses anything that would send the token unprotected", () => {
    for (const bad of ["", "http://jira.example.com", "file:///c:/x", "https://user:pw@jira.example.com"]) {
      expect(() => normalizeJiraUrl(bad), bad).toThrow();
    }
  });

  it("links to the personal access token page", () => {
    expect(tokenPageUrl("jira.example.com/jira")).toBe(
      "https://jira.example.com/jira/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens");
  });
});
