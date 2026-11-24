# language: en
Feature: YouTube watch list collection and playback

  Scenario: Collect videos into a watch list and play
    Given navigate page="inicial"
    When repeat for each
      """
      When search query="<video_type>"
      And click element="video action menu"
      And click element="add to queue option"
      Then verify visible element="watch list queue"

      Examples:
        | video_type      |
        | Lo-Fi Chill     |
        | Nature 4K       |
        | Jazz Piano      |
        | Classical Music |
      """
    When click element="watch list queue"
    Then verify visible element="video player"
    When press key="k" element="video player"
    Then wait seconds="10"
