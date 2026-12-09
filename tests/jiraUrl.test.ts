import { describe, it, expect } from "vitest";
import { issueKeyFromJiraInput as key } from "@/ui/jiraUrl";

describe("issueKeyFromJiraInput", () => {
  it("reads browse links, board links and bare keys", () => {
    expect(key("https://jira.example.com/browse/PROJ-123")).toBe("PROJ-123");
    expect(key("  https://jira.example.com/browse/proj-7?focusedCommentId=5 ")).toBe("PROJ-7");
    expect(key("https://jira.example.com/jira/software/projects/ABC/boards/4?selectedIssue=ABC-42")).toBe("ABC-42");
    expect(key("https://jira.example.com/secure/RapidBoard.jspa?rapidView=4&issueKey=ABC-9")).toBe("ABC-9");
    expect(key("PROJ-5")).toBe("PROJ-5");
  });
  it("ignores everything else", () => {
    expect(key("")).toBeNull();
    expect(key("Fix the login page")).toBeNull();
    expect(key("https://example.com/")).toBeNull();
    expect(key("PROJ-5 and more")).toBeNull();
    expect(key("javascript:alert(1)//browse/PROJ-1")).toBeNull();
  });
});
